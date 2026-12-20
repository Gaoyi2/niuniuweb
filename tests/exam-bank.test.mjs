import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const bank = JSON.parse(await readFile(new URL('../public/data/exam-bank.json', import.meta.url), 'utf8'));

test('题库结构与总数一致', () => {
  assert.equal(bank.format, 'single_choice');
  assert.equal(bank.total_questions, bank.sections.reduce((n, s) => n + s.questions.length, 0));
  assert.ok(bank.total_questions > 0);
});

test('每题均有四个不重复选项和有效答案', () => {
  for (const section of bank.sections) {
    for (const q of section.questions) {
      assert.ok(q.id && q.question, `题目缺少 id 或题干: ${q.id}`);
      assert.deepEqual(Object.keys(q.options).sort(), ['A', 'B', 'C', 'D']);
      assert.equal(new Set(Object.values(q.options).map(v => String(v).trim())).size, 4, `选项重复: ${q.id}`);
      assert.ok(['A', 'B', 'C', 'D'].includes(q.answer), `答案无效: ${q.id}`);
      assert.equal(q.answer_text, q.options[q.answer], `答案文本与选项不一致: ${q.id}`);
    }
  }
});

test('题目 ID 与规范化题干不重复', () => {
  const ids = new Set();
  const stems = new Set();
  for (const section of bank.sections) {
    for (const q of section.questions) {
      assert.ok(!ids.has(q.id), `重复题目 ID: ${q.id}`);
      ids.add(q.id);
      const stem = q.question.normalize('NFKC').replace(/[\s，。！？、；：,.!?;:（）()【】\[\]“”"'‘’]/g, '').toLowerCase();
      assert.ok(!stems.has(stem), `重复题干: ${q.id}`);
      stems.add(stem);
    }
  }
});

test('考试前端脚本语法有效', () => {
  const result = spawnSync(process.execPath, ['--check', fileURLToPath(new URL('../public/assets/exam.js', import.meta.url))], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr || result.stdout);
});
