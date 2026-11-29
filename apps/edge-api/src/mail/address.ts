import { isClientIP } from '../../../../packages/shared/api-client';

// ConsultationNotice uses PHP FILTER_VALIDATE_EMAIL (stricter than booking's RFC validator).
export function isNoticeRecipient(value:string):boolean {
  if(!/^[\x20-\x7e]+$/.test(value) || new TextEncoder().encode(value).length>254)return false;
  const at=value.lastIndexOf('@');if(at<1)return false;
  const local=value.slice(0,at),domain=value.slice(at+1);
  if(local.length>64)return false;
  const quoted=/^"(?:[^\s"\\]|\\[\x20-\x7e])*"$/.test(local);
  if(!quoted && (!/^[a-zA-Z0-9!#$%&'*+/=?^_`{|}~.-]+$/.test(local) || local.startsWith('.') || local.endsWith('.') || local.includes('..')))return false;
  if(domain.startsWith('[')&&domain.endsWith(']'))return isClientIP(domain.slice(1,-1).replace(/^IPv6:/i,''));
  const labels=domain.split('.');return labels.length>=2 && labels.every(part=>/^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?$/.test(part)) && !/^\d+$/.test(labels.at(-1)!);
}
