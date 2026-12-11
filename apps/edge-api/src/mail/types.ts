export type MailMessage={to:string;subject:string;html:string;text:string;replyTo?:string|null};
export type AppointmentMailData={kind:'confirmed'|'options';name:string|null;purpose:string;meeting:string;when:string|null;options:string[];link:string};
