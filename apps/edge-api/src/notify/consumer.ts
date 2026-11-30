import type { AppointmentNotification,CustomerAlertNotification,CustomerCodeNotification,Env,NotifyMessage,StaffNotification } from '../env';
import { sha256 } from '../http/auth';
import { MailDeliveryError,sendGraphMail } from '../mail/graph';
import { customerMail } from '../mail/customer';
import { staffMail } from '../mail/staff';
import { appointmentMail } from '../modules/public/notice';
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
export async function consumeNotifications(batch:MessageBatch<NotifyMessage>,env:Env):Promise<void> {
  for(const message of batch.messages) {
    try {
      const job=appointmentJob(message.body)??customerJob(message.body)??staffJob(message.body);
      if(batch.queue===env.NOTIFY_DEAD_LETTER_QUEUE){
        const id=await sha256(job?.id??('queue-message|'+message.id));
        await recordNotificationFailure(env,id,job);
        if(!await alertNotificationFailure(env,id))throw new MailDeliveryError();
      } else {
        if(!job)throw new MailDeliveryError();
        const mail=await (job.type==='appointment.email'?appointmentMail(env,job):job.type==='customer.sign-in-code'||job.type==='customer.sign-in-alert'?customerMail(env,job):staffMail(env,job));
        if(mail)await sendGraphMail(env,mail);
      }
      message.ack();
    } catch(error) {
      message.retry({delaySeconds:error instanceof MailDeliveryError?error.retryAfterSeconds:60});
    }
  }
}
