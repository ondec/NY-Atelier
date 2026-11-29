import type { NotifyMessage } from '../env';

// Never acknowledge/drop a notification before its module has implemented delivery.
export function consumeNotifications(batch: MessageBatch<NotifyMessage>): void {
  batch.retryAll();
}
