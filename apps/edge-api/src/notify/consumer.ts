import type { Env,NotifyMessage } from '../env';
import { MailDeliveryError,sendGraphMail } from '../mail/graph';

export async function consumeNotifications(batch:MessageBatch<NotifyMessage>,env:Env):Promise<void> {
  for(const message of batch.messages) {
    try {
      if(message.body.type!=='appointment.email'||!message.body.mail)throw new MailDeliveryError();
      await sendGraphMail(env,message.body.mail);message.ack();
    } catch(error) {
      message.retry({delaySeconds:error instanceof MailDeliveryError?error.retryAfterSeconds:60});
    }
  }
}
