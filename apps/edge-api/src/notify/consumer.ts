import type { AppointmentNotification,CourierReadyNotification,CustomerAlertNotification,CustomerCodeNotification,Env,NotifyMessage,OrderUpdateNotification,PaymentReceiptNotification,SaleReceiptNotification,StaffAlertKind,StaffAlertNotification,StaffNotification } from '../env';
import { sha256 } from '../http/auth';
import { MailDeliveryError,sendGraphMail } from '../mail/graph';
import { customerMail } from '../mail/customer';
import { staffMail } from '../mail/staff';
import { appointmentMail } from '../modules/public/notice';
import { courierReadyMail,deliverOrderUpdate,failOrderUpdate } from '../mail/order';
import { staffAlertMail } from '../mail/staff-alert';
import { paymentReceiptMail,saleReceiptMail } from '../mail/receipt';
import { UUID_PATTERN } from '../modules/public/validation';
import { alertNotificationFailure,recordNotificationFailure } from './failures';

function appointmentJob(value:unknown):AppointmentNotification|undefined {
  if(!value || typeof value!=='object' || !('type' in value) || value.type!=='appointment.email' || !('consultationId' in value) || !('version' in value) || !('kind' in value))return;
  if(typeof value.consultationId!=='string' || value.consultationId.length!==36 || !new RegExp(`^${UUID_PATTERN}$`).test(value.consultationId) || typeof value.version!=='number' || !Number.isSafeInteger(value.version) || value.version<1 || (value.kind!=='confirmed' && value.kind!=='options'))return;
  return {type:'appointment.email',id:`appointment-${value.consultationId}-${value.version}-${value.kind}`,consultationId:value.consultationId,version:Number(value.version),kind:value.kind as 'confirmed'|'options'};
}
function customerJob(value:unknown):CustomerCodeNotification|CustomerAlertNotification|undefined {
 if(!value||typeof value!=='object'||!('type' in value))return;
 if(value.type==='customer.sign-in-code'&&'challengeId' in value&&typeof value.challengeId==='string'&&value.challengeId.length===36&&new RegExp(`^${UUID_PATTERN}$`).test(value.challengeId))return {type:'customer.sign-in-code',id:'customer-code-'+value.challengeId,challengeId:value.challengeId};
 if(value.type==='customer.sign-in-alert'&&'eventId' in value&&typeof value.eventId==='number'&&Number.isSafeInteger(value.eventId)&&value.eventId>0)return {type:'customer.sign-in-alert',id:'customer-alert-'+value.eventId,eventId:value.eventId};
}
function staffJob(value:unknown):StaffNotification|undefined{
 if(!value||typeof value!=='object'||!('type' in value)||!('deliveryId' in value)||(value.type!=='staff.invitation'&&value.type!=='staff.password-reset')||typeof value.deliveryId!=='string'||value.deliveryId.length!==36||!new RegExp(`^${UUID_PATTERN}$`).test(value.deliveryId))return;
 return {type:value.type,id:(value.type==='staff.invitation'?'staff-invitation-':'staff-reset-')+value.deliveryId,deliveryId:value.deliveryId};
}
const ALERT_KINDS:StaffAlertKind[]=['sent_to_production','back_to_front_desk','to_package','returned'];
const positive=(value:unknown):value is number=>typeof value==='number'&&Number.isSafeInteger(value)&&value>0;
function orderJob(value:unknown):OrderUpdateNotification|CourierReadyNotification|StaffAlertNotification|undefined{
 if(!value||typeof value!=='object'||!('type' in value)||!('eventId' in value)||!positive(value.eventId))return;
 if(value.type==='order.update')return {type:'order.update',id:'order-event-'+value.eventId,eventId:value.eventId};
 if(value.type==='order.staff-alert'&&'kind' in value&&typeof value.kind==='string'&&ALERT_KINDS.includes(value.kind as StaffAlertKind)&&'userId' in value&&(value.userId===null||positive(value.userId)))return {type:'order.staff-alert',id:`order-alert-${value.eventId}-${value.userId??'desk'}`,kind:value.kind as StaffAlertKind,eventId:value.eventId,userId:value.userId as number|null};
 if(value.type==='order.courier-ready'&&'userId' in value&&positive(value.userId))return {type:'order.courier-ready',id:`order-courier-${value.eventId}-${value.userId}`,eventId:value.eventId,userId:value.userId};
}
function receiptJob(value:unknown):PaymentReceiptNotification|SaleReceiptNotification|undefined{
 if(!value||typeof value!=='object'||!('type' in value))return;
 const uuid=(v:unknown):v is string=>typeof v==='string'&&v.length===36&&new RegExp(`^${UUID_PATTERN}$`).test(v);
 if(value.type==='order.payment-receipt'&&'entryId' in value&&uuid(value.entryId))return {type:'order.payment-receipt',id:'payment-receipt-'+value.entryId,entryId:value.entryId};
 if(value.type==='sale.receipt'&&'saleId' in value&&uuid(value.saleId))return {type:'sale.receipt',id:'sale-receipt-'+value.saleId,saleId:value.saleId};
}
export async function consumeNotifications(batch:MessageBatch<NotifyMessage>,env:Env):Promise<void> {
  for(const message of batch.messages) {
    try {
      const job=appointmentJob(message.body)??customerJob(message.body)??staffJob(message.body)??orderJob(message.body)??receiptJob(message.body);
      if(batch.queue===env.NOTIFY_DEAD_LETTER_QUEUE){
        const id=await sha256(job?.id??('queue-message|'+message.id));
        if(job?.type==='order.update')await failOrderUpdate(env,job);
        await recordNotificationFailure(env,id,job);
        if(!await alertNotificationFailure(env,id))throw new MailDeliveryError();
      } else {
        if(!job)throw new MailDeliveryError();
        if(job.type==='order.update')await deliverOrderUpdate(env,job);
        else {
          const mail=await (job.type==='order.payment-receipt'?paymentReceiptMail(env,job):job.type==='sale.receipt'?saleReceiptMail(env,job):job.type==='appointment.email'?appointmentMail(env,job):job.type==='customer.sign-in-code'||job.type==='customer.sign-in-alert'?customerMail(env,job):job.type==='order.courier-ready'?courierReadyMail(env,job):job.type==='order.staff-alert'?staffAlertMail(env,job):staffMail(env,job));
          if(mail)await sendGraphMail(env,mail);
        }
      }
      message.ack();
    } catch(error) {
      message.retry({delaySeconds:error instanceof MailDeliveryError?error.retryAfterSeconds:60});
    }
  }
}
