import { describe, expect, it } from 'vitest';
import { block, brand, layout } from '../src/mail/layout';
import { renderAppointment } from '../src/mail/appointment';
import { orderUpdateMail } from '../src/mail/order';
import type { Env } from '../src/env';

describe('NY email layout', () => {
  it('wraps every email in the NY page with the logo from the staff workspace', () => {
    const mailBrand = brand({ APP_ENV: 'production', NY_STAFF_PORTAL_URL: 'https://workspace.example.com/' } as unknown as Env);
    expect(mailBrand.logo).toBe('https://workspace.example.com/email/ny-mark.png');
    const html = layout(mailBrand, block.title('Reset your password'));
    expect(html).toContain('<img src="https://workspace.example.com/email/ny-mark.png"');
    expect(html).toContain('NY ATELIER');
    expect(html).toContain('MADE WITH INTENTION');
    expect(html).toContain('background-color:#F6F3EC');
    expect(html).toContain('Reset your password</h1>');
  });
  it('leaves the logo out when the workspace address is missing', () => {
    const mailBrand = brand({ APP_ENV: 'production' } as unknown as Env);
    expect(mailBrand.logo).toBeNull();
    expect(layout(mailBrand, '')).not.toContain('<img');
  });
  it('escapes text in every block', () => {
    const html = block.title('<b>') + block.text('a & b\nc') + block.button('https://x.test/?a=1&b="2"', '<Go>') + block.details([['<k>', '<v>']]) + block.code('<1>')
      + block.list(['<li>']) + block.timeline([{ label: '<s>', state: 'current', date: null, note: '<n>' }]);
    expect(html).not.toMatch(/<(b|k|v|1|s|n)>/);
    expect(html).toContain('a &amp; b<br>c');
    expect(html).toContain('href="https://x.test/?a=1&amp;b=&quot;2&quot;"');
  });
  it('brands the appointment and order emails', () => {
    const appointment = renderAppointment({ kind: 'confirmed', name: 'Ama', purpose: 'Fitting', meeting: 'In person', when: 'Friday 2 January, 10:00', options: [], link: 'https://site.example.com/r' });
    expect(appointment.html).toContain('MADE WITH INTENTION');
    expect(appointment.html).toContain('View appointment</a>');
    const order = orderUpdateMail('a@example.com', 'NY-1', 'Ready', null, [{ label: 'Ready', state: 'current', date: null, note: null }], null);
    expect(order.html).toContain('Your order so far');
    expect(order.html).toContain('>Now</span>');
  });
});
