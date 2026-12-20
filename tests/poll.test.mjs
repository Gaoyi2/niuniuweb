import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

test('automatic refresh respects visibility, Shanghai day, backoff and slow requests', () => {
  const app = readFileSync('public/assets/app.js','utf8');
  const js = app.slice(app.indexOf('  var nextPollAt'), app.indexOf('  var IS_MAC'));
  let now = Date.parse('2026-12-19T18:00:00+08:00'), calls = 0;
  const state = { range:'today', modal:{}, chatModal:{}, palette:{} };
  const document = {};
  const clock = vm.createContext({document, state, loadData:()=>calls++, time:()=>now});
  vm.runInContext('Date.now = time; Math.random = () => 0;'+js,clock);
  const tick = (delta, expected) => {
    now += delta;
    clock.pollIfDue();
    assert.equal(calls,expected);
  };
  clock.schedulePoll();
  tick(44999,0);
  document.hidden = true;
  tick(1,0);
  document.hidden = false;
  state.loading = true;
  tick(100,0);
  state.loading = false;
  state.paused = true;
  tick(0,0);
  state.paused = false;
  tick(0,1);
  clock.schedulePoll({retryMs:110000});
  tick(109999,1);
  tick(1,2);
  state.range='7d';
  clock.schedulePoll();
  tick(179999,2);
  tick(1,3);
  for(const range of ['lastmonth','yesterday']) {
    state.range=range;
    tick(100,3);
  }
  Object.assign(state,{range:'custom',from:'2026-12-18',to:'2026-12-19'});
  tick(1,4);
  tick(6*3600000,4);
});
