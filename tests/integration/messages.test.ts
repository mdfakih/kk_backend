import { describe, expect, it } from 'vitest';
import { applications, enquiries, feedback } from '../../src/db/schema.js';
import { useHarness } from '../helpers/setup.js';

const h = useHarness();
const enquiry = { name: 'A', phone: '९८७६५४३२१०', topic: 'general', message: 'Hello', consent: true, kk_hp: '' };
const application = { name: 'B', phone: '9876543210', email: 'B@Example.org', department: 'Nursing',
  qualification: 'GNM', experienceYears: 0, consent: true };
const review = { name: 'C', rating: 5, message: 'Good care', mayPublish: true };
const forms = [['enquiries', enquiry], ['applications', application], ['feedback', review]] as const;

describe('forms', () => {
  it('stores each form and answers 201', async () => {
    for (const [path, body] of forms) {
      const reply = await h.call('POST', `/${path}`, { body });
      expect(reply.status).toBe(201);
      expect(reply.body.data).toEqual({ received: true });
    }
    expect((await h.db.select().from(enquiries))[0]!.phone).toBe('9876543210');
    expect((await h.db.select().from(applications))[0]).toMatchObject({ email: 'b@example.org', message: null });
  });

  it('refuses a filled honeypot and stores nothing', async () => {
    for (const [path, body] of forms) {
      const reply = await h.call('POST', `/${path}`, { body: { ...body, kk_hp: 'bot' } });
      expect(reply.body.error.code).toBe('VALIDATION');
    }
    for (const table of [enquiries, applications, feedback]) {
      expect(await h.db.select().from(table)).toHaveLength(0);
    }
  });

  it('validates ranges and lengths', async () => {
    const bad = await h.call('POST', '/feedback', { body: { ...review, rating: 6, message: 'a'.repeat(1501) } });
    expect(bad.body.error.fields).toEqual({ rating: 'out_of_range', message: 'too_long' });
    const career = await h.call('POST', '/applications', { body: { ...application, experienceYears: 61, email: '' } });
    expect(career.body.error.fields).toEqual({ experienceYears: 'out_of_range', email: 'required' });
  });
});

describe('public feedback', () => {
  const seedRow = (name: string, status: string, mayPublish: boolean, createdAt: Date) =>
    h.db.insert(feedback).values({ name, rating: 4, message: 'm', mayPublish, status, createdAt });

  it('shows only approved and publishable rows, newest first, at most 12', async () => {
    await seedRow('unapproved', 'new', true, new Date());
    await seedRow('private', 'approved', false, new Date());
    await seedRow('hidden', 'hidden', true, new Date());
    for (let i = 1; i <= 13; i += 1) {
      await seedRow(`ok-${i}`, 'approved', true, new Date(Date.UTC(2026, 0, i, 20)));
    }
    const { data } = (await h.call('GET', '/feedback')).body;
    expect(data).toHaveLength(12);
    expect(data[0]).toEqual({ name: 'ok-13', rating: 4, message: 'm', department: null, date: '2026-01-14' });
  });
});
