import type { AppointmentNotification,Env,NotifyMessage } from '../env';
import { sha256 } from '../http/auth';
import { MailDeliveryError,sendGraphMail } from '../mail/graph';
import { appointmentMail } from '../modules/public/notice';
import { UUID_PATTERN } from '../modules/public/validation';
import { alertNotificationFailure,recordNotificationFailure } from './failures';

function appointmentJob(value:unknown):AppointmentNotification|undefined {
  if(!value || typeof value!=='object' || !('type' in value) || value.type!=='appointment.email' || !('consultationId' in value) || !('version' in value) || !('kind' in value))return;
  if(typeof value.consultationId!=='string' || value.consultationId.length!==36 || !new RegExp(`^${UUID_PATTERN}$`).test(value.consultationId) || typeof value.version!=='number' || !Number.isSafeInteger(value.version) || value.version<1 || (value.kind!=='confirmed' && value.kind!=='options'))return;
  return {type:'appointment.email',id:`appointment-${value.consultationId}-${value.version}-${value.kind}`,consultationId:value.consultationId,version:Number(value.version),kind:value.kind as 'confirmed'|'options'};
}
export async function consumeNotifications(batch:MessageBatch<NotifyMessage>,env:Env):Promise<void> {
  for(const message of batch.messages) {
    try {
      const job=appointmentJob(message.body);
      if(batch.queue===env.NOTIFY_DEAD_LETTER_QUEUE){
        const id=await sha256(job?.id??('queue-message|'+message.id));
        await recordNotificationFailure(env,id,job);
        if(!await alertNotificationFailure(env,id))throw new MailDeliveryError();
      } else {
        if(!job)throw new MailDeliveryError();
        const mail=await appointmentMail(env,job);
        if(mail)await sendGraphMail(env,mail);
      }
      message.ack();
    } catch(error) {
      message.retry({delaySeconds:error instanceof MailDeliveryError?error.retryAfterSeconds:60});
    }
  }
}
