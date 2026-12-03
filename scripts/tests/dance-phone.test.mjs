import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';

const html = readFileSync(new URL('../../public/dance/tanec_app.html', import.meta.url), 'utf8');
const parts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
const context = vm.createContext({});
parts.slice(0, 2).forEach(part => vm.runInContext(part[1], context));
const { DanceRef, DanceScoreV2 } = context;

const t = Array.from({ length: 251 }, (_, i) => i / 50);
const ref = {
  t50: t,
  vert: t.map(s => Math.sin(s * 5)),
  mag: t.map(s => Math.hypot(Math.sin(s * 5), 2 * Math.sin(s * 3))),
};
const features = {
  t,
  valid: t.map(() => true),
  vert: ref.vert,
  mag: ref.mag,
};
const move = { start: 1.6, end: 2.2, name: 'вперёд' };

test('карточка с нулевым покрытием возвращает отсутствие данных', () => {
  const valid = t.map(() => false);
  assert.equal(DanceRef.scoreCard({ ...features, valid }, ref, move).kind, 'nodata');
  const hold = { ...move, name: 'держи' };
  const quiet = { ...ref, mag: t.map(() => 0) };
  assert.equal(DanceRef.scoreCard({ ...features, valid }, quiet, hold).kind, 'nodata');
});

test('пропуск исходных замеров не заполняет маску интерполяцией', () => {
  const times = t.filter(s => s < 1 || s > 3.5);
  const gap = t.map(s => s > 1 && s < 3.5);
  const acc = times.map(s => [2 * Math.sin(s * 3), Math.sin(s * 5), 0]);
  const ev = { t: times, acc, accg: acc.map(([x, y, z]) => [x, y + 9.81, z]), rot: times.map(() => [0, 0, 0]) };
  const F = DanceScoreV2.phoneFeatures(ev, 'v2', { f: [0, 1, 0], n: [0, 0, 1] });
  assert.equal(F.valid.filter((valid, i) => valid && gap[i] && t[i] > 1.15 && t[i] < 3.35).length, 0);
  assert.equal(DanceRef.scoreCard(F, ref, move).kind, 'nodata');
});

test('полная запись оценивается и короткий пропуск оставляет движение доступным', () => {
  const full = DanceRef.scoreCard(features, ref, move);
  assert.equal(full.kind, 'move');
  assert.equal(full.coverage, 1);
  assert.ok(full.total >= 75);
  const valid = t.map(s => s < 1.8 || s > 1.84);
  const partial = DanceRef.scoreCard({ ...features, valid }, ref, move);
  assert.equal(partial.kind, 'move');
  assert.ok(partial.coverage >= 0.8);
});

function calibration() {
  const times = Array.from({ length: 450 }, (_, i) => i / 50);
  const theta = s => s < 3 ? 0 : s < 4 ? (s - 3) * Math.PI : s < 6 ? Math.PI :
    s < 7 ? Math.PI - (s - 6) * Math.PI / 2 : Math.PI / 2;
  return { t: times, accg: times.map(s => [9.81 * Math.sin(theta(s)), -9.81 * Math.cos(theta(s)), 0]),
    rot: times.map(s => [s >= 3 && s < 4 ? 180 : s >= 6 && s < 7 ? -90 : 0, 0, 0]) };
}

test('метки трёх подсказок применяются, старые записи читаются', () => {
  const events = calibration();
  assert.equal(DanceScoreV2.calibrate(events, [0, 3, 6]).ok, true);
  assert.equal(DanceScoreV2.calibrate(events).ok, true);
  assert.equal(DanceScoreV2.calibrate(events, [0, 3, 3]).ok, false);
  assert.equal(DanceScoreV2.calibrate(events, [0, 2, 2.9]).ok, false);
});

test('пустые компоненты датчиков не считаются замерами', () => {
  const events = calibration();
  events.rot = events.rot.map(() => [null, 0, 0]);
  assert.equal(DanceScoreV2.calibrate(events, [0, 3, 6]).ok, false);
});

test('команда карточки выбирается по танцору', () => {
  const track = Array.from({ length: 25 }, () => [0, 0, 0]).flat();
  const song = { dancers: 2, end: 1, acc: [track, track], cards: [[0, 1, ['вперёд', 'держи'], 0]] };
  assert.equal(DanceRef.buildRef(song, 15, 1).moves[0].name, 'держи');
});

test('итог записи отделяет пропуск и читает новую и старую калибровку', () => {
  const events = calibration();
  const calib = events.t.map((t, i) => ({ t, accg: events.accg[i], rot: events.rot[i] }));
  const dance = t.filter(s => s < 1 || s > 3.5).map(t => ({
    t, acc: [0, Math.sin(t * 3), 0], accg: [0, 9.81 + Math.sin(t * 3), 0], rot: [0, 0, 0],
  }));
  const ref = t.filter((_, i) => i % 3 === 0).flatMap(s => [Math.round(100 * Math.sin(s * 3)), 0, 0]);
  const song = { dancers: 1, end: 5, acc: [ref], cards: [[1.6, 2.2, ['вперёд'], 0]] };
  for (const version of [{ v: 2 }, { v: 3, calib_prompts: [0, 3, 6] }]) {
    const score = DanceRef.scoreRecording(DanceScoreV2, { ...version, calib_events: calib, events: dance }, song, 15);
    assert.equal(score.ok, true);
    assert.equal(score.cards[0].grade, 'НЕТ ДАННЫХ');
    assert.equal(score.scored, 0);
    assert.equal(score.totalCards, 1);
    assert.equal(score.max, 0);
  }
});
