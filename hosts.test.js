// What a host announces, one cartridge at its host, and where an installed
// cartridge stands: the generated program replayed against the proved model's
// scripts (../formal/conformance-bifaci.json), and the record that carries a
// host's decision. This library has no switch and no host of its own, so what
// the scripts check here is the program itself, as it crosses into JavaScript.
// Test numbers are shared with the other languages' libraries.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { load } from './formal/index.js';
import { CartridgeAttachmentError, CartridgeAttachmentErrorKind, InstalledCartridgeRecord } from './capdag.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const table = JSON.parse(fs.readFileSync(path.join(here, '..', 'formal', 'conformance-bifaci.json'), 'utf8'));
const model = await load();

function rowsOf(section) {
  assert.ok(table[section]?.length > 0, `the model's table has ${section} rows`);
  return table[section];
}

const camel = name => name.replace(/_(.)/g, (_, letter) => letter.toUpperCase());

function agree(what, script, step, seen, expected) {
  assert.deepEqual(seen, expected, `${what} script ${script}, step ${step}, is the model's`);
}

// TEST25153: what the switch makes of what a host announces.
test('TEST25153: announcements follow the model', () => {
  rowsOf('announce').forEach((row, script) => {
    if (row.kind === 'proves') {
      assert.equal(model.provesHost(row.code), row.proves, `whether '${row.code}' proves its host`);
      return;
    }
    let view = model.hostOpened();
    row.ops.forEach((op, at) => {
      const steps = {
        announce: () => model.hostAnnounced(view, op.attached),
        malformed: () => ({ view: model.hostMalformed(view), ask: null }),
        answer: () => model.hostAnswered(view, op.cartridge, op.answered),
        tick: () => model.hostTick(view),
      };
      const step = steps[op.op]();
      view = step.view;
      agree('announcement', script, at,
        { ask: step.ask, ready: model.hostReady(view), silent: model.hostSilent(view), timed: model.hostTimed(view), routes: model.hostRoutes(view) }, row.steps[at]);
    });
  });
});

// TEST25154: a cartridge at its host. A start that no call asked for keeps none.
test('TEST25154: a cartridge at its host follows the model', () => {
  const keeps = { start: (kept, op) => (op === 'call' ? kept + 1 : kept), keep: kept => kept + 1, endKept: kept => kept - 1, deliverKept: () => 0, refuseKept: () => 0, stopAndRefuseKept: () => 0 };
  rowsOf('hosted').forEach((row, script) => {
    let hosted = model.hostedTaken(row.attached);
    let kept = 0;
    row.ops.forEach((op, at) => {
      const event = { kind: camel(op.op) };
      if (op.op === 'started') event.kept = BigInt(kept);
      if (op.op === 'refuse') event.atOnce = op.at_once;
      const turn = model.hostedOn(hosted, event);
      hosted = turn.next;
      kept = keeps[turn.act.kind]?.(kept, op.op) ?? kept;
      const expected = row.steps[at];
      agree('cartridge', script, at,
        { act: turn.act.kind, place: hosted.place.kind, in_use: model.inUse(hosted), process: hosted.process.kind, serving: Number(hosted.serving), kept },
        { ...expected, act: camel(expected.act) });
    });
  });
});

// TEST25155: where an installed cartridge stands, what a registry's answer says
// of a version, which artifacts are twins, and when what stood of a cartridge goes on
// standing beside its update.
test('TEST25155: where a cartridge stands follows the model', () => {
  const listing = name => (name === null ? null : { kind: camel(name) });
  const standingNamed = name => {
    if (name === 'attached') return { kind: 'attached' };
    if (name.startsWith('awaits_')) return { kind: 'heldBack', awaits: { kind: name.slice('awaits_'.length) } };
    return { kind: 'refused', why: { kind: camel(name) } };
  };
  for (const row of rowsOf('standing')) {
    const where = JSON.stringify(row);
    if (row.kind === 'decide') {
      const held = { listed: 'listed', not_listed: 'not_listed', unanswered: null };
      const standing = model.standingOf({
        copy: row.copy, faulty: row.faulty, quarantined: row.quarantined, disabled: row.disabled,
        voucher: row.voucher === 'nobody' ? { kind: 'nobody' } : { kind: 'registry', held: listing(held[row.voucher]) },
        greeting: { kind: camel(row.greeting) },
      });
      assert.deepEqual(standing, standingNamed(row.standing), where);
    } else if (row.kind === 'stays') {
      const former = row.former === null ? null : standingNamed(row.former);
      assert.equal(model.formerStays(former, row.same, row.callable, standingNamed(row.now)), row.stays, where);
    } else if (row.kind === 'answer') {
      assert.deepEqual(model.verdictAfter(listing(row.held), model.listingOf(row.lists, row.since)), listing(row.then), where);
    } else {
      assert.equal(row.kind, 'twins', where);
      assert.deepEqual(model.twinsOf(row.identities).map(Number), row.twins, where);
    }
  }
});

// TEST25125: a record is attached, with what it can do, or not, with why; one of
// neither shape, one that still names a lifecycle, and one without its registry
// are refused, and what is read is written again as it was.
test('TEST25125: a host announces only what it has decided', () => {
  const identity = { registry_url: null, channel: 'release', id: 'pdf', version: '1.0.0', sha256: 'aa' };
  const error = { kind: 'disabled', message: 'the operator disabled it', detected_at_unix_seconds: 7 };
  const groups = [{ name: 'default', caps: [{ urn: 'cap:echo' }], adapter_urns: [] }];
  for (const record of [
    { ...identity, cap_groups: groups },
    { ...identity, registry_url: 'https://registry.example', attachment_error: error, declared_caps: ['cap:echo'] },
  ]) {
    assert.deepEqual(JSON.parse(JSON.stringify(InstalledCartridgeRecord.fromJSON(record))), record);
  }
  const { registry_url: _, ...unregistered } = identity;
  for (const [record, field] of [
    [{ ...identity, attachment_error: error, cap_groups: [] }, 'cap_groups'],
    [{ ...identity, cap_groups: groups, declared_caps: [] }, 'declared_caps'],
    [{ ...identity, cap_groups: groups, lifecycle: 'operational' }, 'lifecycle'],
    [{ ...unregistered, cap_groups: groups }, 'registry_url'],
  ]) {
    assert.throws(() => InstalledCartridgeRecord.fromJSON(record), new RegExp(`cartridge 'pdf'.*${field}`), field);
  }
  const attachmentError = new CartridgeAttachmentError(CartridgeAttachmentErrorKind.DISABLED, 'why', 7);
  const made = { channel: 'release', id: 'pdf', version: '1.0.0', sha256: 'aa' };
  assert.throws(() => new InstalledCartridgeRecord({ ...made, attachmentError, capGroups: groups }), /cap_groups/);
  assert.throws(() => new InstalledCartridgeRecord({ ...made, declaredCaps: ['cap:echo'] }), /declared_caps/);
});
