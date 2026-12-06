// Test yardımcısı freshTotp (API ve e2e kopyası): adım sınırında kod üretmez, sonraki adımı bekler. Saat sahtedir.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { freshTotp as apiFresh, totp, TOTP_STEP_MS, type TotpClock } from './helpers/totp.ts';
import { freshTotp as e2eFresh } from '../../e2e/tests/helpers/totp.ts';

const SECRET = 'JBSWY3DPEHPK3PXP';
const STEP = 1_800_000_000_000 - (1_800_000_000_000 % TOTP_STEP_MS); // bir adımın başı

function fakeClock(start: number): TotpClock & { slept: number[] } {
  let t = start;
  const slept: number[] = [];
  return { slept, now: () => t, sleep: async (ms) => { slept.push(ms); t += ms; } };
}

for (const [name, fresh] of [['api', apiFresh], ['e2e', e2eFresh]] as const) {
  describe(`freshTotp (${name})`, () => {
    test('29 s into the step: waits for the next step and returns its code', async () => {
      const clock = fakeClock(STEP + 29_000);
      const code = await fresh(SECRET, 0, clock);
      assert.equal(clock.slept.length, 1);
      assert.ok(clock.now() >= STEP + TOTP_STEP_MS, 'the clock moved into the next step');
      assert.equal(code, totp(SECRET, STEP + TOTP_STEP_MS));
      assert.notEqual(code, totp(SECRET, STEP));
    });

    test('29 s into the step with steps=-1: code of the step that was current when called', async () => {
      const clock = fakeClock(STEP + 29_000);
      assert.equal(await fresh(SECRET, -1, clock), totp(SECRET, STEP));
    });

    test('early in the step: no wait, code of the current step', async () => {
      const clock = fakeClock(STEP + 10_000);
      assert.equal(await fresh(SECRET, 0, clock), totp(SECRET, STEP));
      assert.deepEqual(clock.slept, []);
    });

    test('exactly 3 s left: no wait', async () => {
      const clock = fakeClock(STEP + 27_000);
      assert.equal(await fresh(SECRET, 0, clock), totp(SECRET, STEP));
      assert.deepEqual(clock.slept, []);
    });
  });
}
