// The NY Atelier email design, ported from Laravel's "ny" mail theme (apps/api/resources/views/vendor/mail).
// Email apps ignore most <style> rules, so every style is written inline on its element.
// Colours: petrol #123C45, alabaster #F6F3EC, cognac #A85C32, brass #C5A059, slate #1C2326, muted #687773, line #E7E1D6.
import type { Env } from '../env';
import { publicUrl } from '../http/public-url';

export const escape = (value: string) => value.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const lines = (value: string) => escape(value).replace(/\n/g, '<br>');

const SANS = "'Josefin Sans','Helvetica Neue',Helvetica,Arial,sans-serif";
const SERIF = "'Alfa Slab One',Georgia,'Times New Roman',serif";
const P = `color:#1C2326;font-family:${SANS};font-size:16px;line-height:1.6;margin:0 0 16px`;

export type Brand = { logo: string | null; website: string };
/** The logo is served by the staff workspace, as in Laravel's config('mail.brand.logo_url'). */
export function brand(env: Env): Brand {
  let logo: string | null = null;
  try { logo = publicUrl(env, 'NY_STAFF_PORTAL_URL') + '/email/ny-mark.png'; } catch { /* no portal address: no logo */ }
  return { logo, website: 'https://thenyatelier.com' };
}

/** Building blocks. Each takes plain text (escaped here) unless its name says html. */
export const block = {
  kicker: (text: string) => `<p style="color:#A85C32;font-family:${SANS};font-size:11px;font-weight:bold;letter-spacing:0.22em;margin:0 0 10px;text-transform:uppercase">${escape(text)}</p>`,
  title: (text: string) => `<h1 style="color:#123C45;font-family:${SERIF};font-size:26px;font-weight:400;line-height:1.2;margin:0 0 18px">${escape(text)}</h1>`,
  heading: (text: string) => `<h2 style="color:#123C45;font-family:${SANS};font-size:17px;font-weight:bold;margin:26px 0 8px">${escape(text)}</h2>`,
  text: (text: string) => `<p style="${P}">${lines(text)}</p>`,
  /** A paragraph of trusted html (already escaped by the caller). */
  html: (html: string) => `<p style="${P}">${html}</p>`,
  strong: (text: string) => `<strong style="color:#123C45">${escape(text)}</strong>`,
  list: (items: string[]) => `<ul style="color:#1C2326;font-family:${SANS};font-size:16px;line-height:1.6;margin:0 0 16px;padding-left:22px">${items.map(item => `<li>${escape(item)}</li>`).join('')}</ul>`,
  button: (url: string, label: string) => `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:28px auto"><tr><td align="center">`
    + `<a href="${escape(url)}" target="_blank" rel="noopener" style="background-color:#123C45;border:solid #123C45;border-width:14px 30px;border-radius:999px;color:#FFFFFF;display:inline-block;font-family:${SANS};font-size:15px;font-weight:bold;letter-spacing:0.04em;text-decoration:none">${escape(label)}</a>`
    + `</td></tr></table>`,
  note: (text: string) => `<p style="color:#687773;font-family:${SANS};font-size:13px;line-height:1.6;margin:0 0 16px">${lines(text)}</p>`,
  code: (code: string) => `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:8px 0 24px"><tr>`
    + `<td align="center" style="background-color:#F6F3EC;border:1px dashed #C5A059;border-radius:12px;color:#123C45;font-family:'Courier New',Courier,monospace;font-size:30px;font-weight:bold;letter-spacing:0.3em;padding:18px 12px 18px 22px">${escape(code)}</td></tr></table>`,
  /** Highlighted information with a brass edge; takes trusted html. */
  panel: (html: string) => `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-left:3px solid #C5A059;margin:0 0 22px"><tr>`
    + `<td style="background-color:#F6F3EC;border-radius:0 10px 10px 0;color:#1C2326;font-family:${SANS};font-size:16px;line-height:1.6;padding:16px 18px">${html}</td></tr></table>`,
  details: (rows: [string, string][]) => `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-top:1px solid #E7E1D6;margin:6px 0 24px">`
    + rows.map(([label, value]) => `<tr><td width="38%" style="border-bottom:1px solid #E7E1D6;color:#687773;font-family:${SANS};font-size:12px;font-weight:bold;letter-spacing:0.08em;padding:11px 12px 11px 0;text-transform:uppercase;vertical-align:top">${escape(label)}</td>`
      + `<td style="border-bottom:1px solid #E7E1D6;color:#1C2326;font-family:${SANS};font-size:15px;padding:11px 0;vertical-align:top">${lines(value)}</td></tr>`).join('')
    + '</table>',
  /** Bought items: the item on the left in normal text, its price on the right, then the total. */
  items: (rows: [string, string][], total: [string, string]) => `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-top:1px solid #E7E1D6;margin:6px 0 24px">`
    + rows.map(([item, price]) => `<tr><td style="border-bottom:1px solid #E7E1D6;color:#1C2326;font-family:${SANS};font-size:15px;padding:11px 12px 11px 0;vertical-align:top">${escape(item)}</td>`
      + `<td align="right" style="border-bottom:1px solid #E7E1D6;color:#1C2326;font-family:${SANS};font-size:15px;padding:11px 0;vertical-align:top;white-space:nowrap">${escape(price)}</td></tr>`).join('')
    + `<tr><td style="color:#123C45;font-family:${SANS};font-size:15px;font-weight:bold;padding:12px 12px 0 0">${escape(total[0])}</td><td align="right" style="color:#123C45;font-family:${SANS};font-size:15px;font-weight:bold;padding:12px 0 0;white-space:nowrap">${escape(total[1])}</td></tr>`
    + '</table>',
  /** Order progress: done stages ticked, the current one in cognac with "Now", later ones greyed. */
  timeline: (steps: { label: string; state: string; date: string | null; note: string | null }[]) => {
    const dot = (state: string) => {
      const base = `border-radius:999px;display:inline-block;font-family:${SANS};font-size:12px;font-weight:bold;height:20px;line-height:20px;text-align:center;width:20px;`;
      if (state === 'done') return `<span style="${base}background-color:#123C45;border:1.5px solid #123C45;color:#FFFFFF">&#10003;</span>`;
      if (state === 'current') return `<span style="${base}background-color:#FFFFFF;border:1.5px solid #A85C32;color:#A85C32;font-size:10px">&#9679;</span>`;
      if (state === 'skipped') return `<span style="${base}border:1.5px solid #D9D2C4;color:#687773">&#8211;</span>`;
      return `<span style="${base}border:1.5px solid #D9D2C4;color:#FFFFFF">&nbsp;</span>`;
    };
    const label = (state: string) => state === 'current' ? 'color:#A85C32;font-weight:bold' : state === 'upcoming' ? 'color:#9AA3A0' : 'color:#1C2326';
    return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-top:1px solid #E7E1D6;margin:22px 0 18px">`
      + `<tr><td colspan="2" style="color:#687773;font-family:${SANS};font-size:12px;font-weight:bold;letter-spacing:0.08em;padding:14px 0 8px;text-transform:uppercase">Your order so far</td></tr>`
      + steps.map(step => `<tr><td width="34" style="padding:7px 0;vertical-align:top">${dot(step.state)}</td><td style="font-family:${SANS};font-size:15px;padding:7px 0;vertical-align:top">`
        + `<span style="${label(step.state)}">${escape(step.label)}</span>`
        + (step.state === 'current' ? `<span style="background-color:#F6EDE6;border-radius:999px;color:#A85C32;font-size:11px;font-weight:bold;letter-spacing:0.08em;margin-left:8px;padding:2px 9px;text-transform:uppercase">Now</span>` : '')
        + (step.note ?? step.date ? `<br><span style="color:#687773;font-size:12px">${escape(step.note ?? step.date ?? '')}</span>` : '')
        + '</td></tr>').join('')
      + '</table>';
  },
  signature: () => `<p style="border-top:1px solid #E7E1D6;color:#123C45;font-family:${SANS};font-size:14px;margin:26px 0 0;padding-top:18px">With care, NY Atelier</p>`,
};

/** Wraps the body blocks in the NY page: alabaster background, logo header, white rounded card, footer. */
export function layout(brand: Brand, body: string): string {
  const site = escape(brand.website), host = escape(brand.website.replace(/^https?:\/\//, ''));
  const logo = brand.logo ? `<img src="${escape(brand.logo)}" width="64" height="64" alt="" style="border:0;display:block;height:64px;margin:0 auto 12px;width:64px">` : '';
  return '<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0">'
    + '<meta name="color-scheme" content="light"><meta name="supported-color-schemes" content="light"><title>NY Atelier</title>'
    + '<link href="https://fonts.googleapis.com/css2?family=Alfa+Slab+One&family=Josefin+Sans:wght@400;600;700&display=swap" rel="stylesheet">'
    + '<style>@media only screen and (max-width:600px){.inner-body,.footer{width:100% !important}.content-cell{padding:30px 24px 26px !important}}</style></head>'
    + `<body style="-webkit-text-size-adjust:none;background-color:#F6F3EC;color:#1C2326;margin:0;padding:0;width:100%">`
    + `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#F6F3EC"><tr><td align="center" style="padding:0 12px">`
    + `<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:36px 0 22px">`
    + `<a href="${site}" style="color:#123C45;display:inline-block;text-decoration:none">${logo}`
    + `<span style="color:#123C45;display:block;font-family:${SANS};font-size:14px;font-weight:bold;letter-spacing:0.32em;margin-left:0.32em">NY ATELIER</span>`
    + `<span style="color:#7A8B7B;display:block;font-family:${SANS};font-size:9px;font-weight:bold;letter-spacing:0.28em;margin-top:6px">MADE WITH INTENTION</span></a></td></tr>`
    + `<tr><td align="center"><table class="inner-body" role="presentation" width="570" cellpadding="0" cellspacing="0" style="background-color:#FFFFFF;border:1px solid #E7E1D6;border-radius:18px;margin:0 auto;width:570px">`
    + `<tr><td class="content-cell" style="padding:40px 40px 34px;word-break:break-word">${body}</td></tr></table></td></tr>`
    + `<tr><td align="center"><table class="footer" role="presentation" width="570" cellpadding="0" cellspacing="0" style="margin:0 auto;width:570px"><tr>`
    + `<td align="center" style="color:#687773;font-family:${SANS};font-size:12px;line-height:1.6;padding:28px 32px 40px">`
    + `<span style="color:#123C45;font-size:11px;font-weight:bold;letter-spacing:0.24em">NY ATELIER</span><br>`
    + `<a href="${site}" style="color:#123C45;text-decoration:underline">${host}</a><br>© ${new Date().getUTCFullYear()} NY Atelier</td></tr></table></td></tr>`
    + '</table></td></tr></table></body></html>';
}
