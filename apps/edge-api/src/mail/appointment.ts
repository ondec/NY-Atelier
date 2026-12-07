import { phpTruthy } from '../modules/public/data';
import type { AppointmentMailData } from './types';
import { block,escape,layout,type Brand } from './layout';
export function renderAppointment(data:AppointmentMailData,brand:Brand={logo:null,website:'https://thenyatelier.com'}) {
  const confirmed=data.kind==='confirmed';const heading=confirmed?'Your appointment is confirmed':'Please choose a time';
  const greeting=confirmed?(phpTruthy(data.name)?`Hello ${data.name}, we`:'We')+' look forward to seeing you.':(phpTruthy(data.name)?`Hello ${data.name}, your`:'Your')+` requested time for ${data.purpose} isn’t free. These times are:`;
  const label=confirmed?'View appointment':'Choose a time';
  const detail=confirmed?`${data.purpose} · ${data.meeting}\n\n${data.when} (Accra time)`:data.options.map(v=>'- '+v).join('\n');
  const note=confirmed?'':'If none of them suit you, open the link and tell us; the team will find another time.';
  const text=['NY ATELIER · MADE WITH INTENTION','Appointment',heading,greeting,detail,`${label}: ${data.link}`,note,'Questions? Reply to this email.','With care, NY Atelier'].filter(Boolean).join('\n\n');
  const body=block.kicker('Appointment')+block.title(heading)+(confirmed
    ?block.text(greeting)+block.panel(`${block.strong(data.purpose)} · ${escape(data.meeting)}<br><br>${escape(data.when??'')} (Accra time)`)+block.button(data.link,label)
    :block.text(greeting)+block.list(data.options)+block.button(data.link,label)+block.text(note))
    +block.note('Questions? Reply to this email.')+block.signature();
  const html=layout(brand,body);
  return {subject:confirmed?'NY Atelier · Your appointment is confirmed':'NY Atelier · Please choose a time',html,text};
}
