import { phpTruthy } from '../modules/public/data';
import type { AppointmentMailData } from './types';
const escape=(value:string)=>value.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
export function renderAppointment(data:AppointmentMailData) {
  const confirmed=data.kind==='confirmed';const heading=confirmed?'Your appointment is confirmed':'Please choose a time';
  const greeting=confirmed?(phpTruthy(data.name)?`Hello ${data.name}, we`:'We')+' look forward to seeing you.':(phpTruthy(data.name)?`Hello ${data.name}, your`:'Your')+` requested time for ${data.purpose} isn’t free. These times are:`;
  const label=confirmed?'View appointment':'Choose a time';
  const detail=confirmed?`${data.purpose} · ${data.meeting}\n\n${data.when} (Accra time)`:data.options.map(v=>'- '+v).join('\n');
  const note=confirmed?'':'If none of them suit you, open the link and tell us; the team will find another time.';
  const text=['NY ATELIER · MADE WITH INTENTION','Appointment',heading,greeting,detail,`${label}: ${data.link}`,note,'Questions? Reply to this email.','With care, NY Atelier'].filter(Boolean).join('\n\n');
  const detailHtml=confirmed?`<p><strong>${escape(data.purpose)}</strong> · ${escape(data.meeting)}</p><p>${escape(data.when??'')} (Accra time)</p>`:`<ul>${data.options.map(v=>`<li>${escape(v)}</li>`).join('')}</ul>`;
  const html=`<!doctype html><html><body style="background:#F6F3EC;color:#123C45;font-family:Arial,sans-serif"><main style="max-width:600px;margin:auto;padding:32px"><p>NY ATELIER · MADE WITH INTENTION</p><p>Appointment</p><h1>${heading}</h1><p>${escape(greeting)}</p>${detailHtml}<p><a href="${escape(data.link)}">${label}</a></p>${note?`<p>${escape(note)}</p>`:''}<p>Questions? Reply to this email.</p><p>With care, NY Atelier</p></main></body></html>`;
  return {subject:confirmed?'NY Atelier · Your appointment is confirmed':'NY Atelier · Please choose a time',html,text};
}
