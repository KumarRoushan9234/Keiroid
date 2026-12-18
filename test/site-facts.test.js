import test from 'node:test';
import assert from 'node:assert/strict';
import { siteFacts } from '../scripts/site-facts.mjs';

const data = {
  dry: [
    { server: 'keiroid', tools: 21, toolDefinitionTokens: 3000, firstContactTokens: { form: 100, compare: 200, 'long-page': 5000, app: 150 } },
    { server: 'playwright', tools: 25, toolDefinitionTokens: 4400, firstContactTokens: { form: 250, compare: 400, 'long-page': 65000, app: 80 } },
  ],
  script: ['form', 'compare', 'long-page', 'app'].flatMap((task) => [
    { server: 'keiroid', task, dollars: 0.05 }, { server: 'playwright', task, dollars: 0.1 },
  ]),
  memory: { idle: { processes: 5, memoryMB: 307 }, fivePages: { processes: 11, memoryMB: 770 } },
  demo: [{ id: 'nyc-population', title: 'A <fact>', answer: '8,584,629 people', toolCalls: 2, seconds: 6.2, human: false }],
};

test('site facts: the headline numbers come from the saved data', () => {
  const { __STATS__ } = siteFacts(data);
  assert.match(__STATS__, /13×/);
  assert.match(__STATS__, /6\.2 s/);
  assert.match(__STATS__, /307 MB/);
});

test('site facts: a bar is scaled to the larger value in its row, and never empty', () => {
  const { __CHARTS__ } = siteFacts(data);
  assert.match(__CHARTS__, /value="8"/); // 5,000 of 65,000
  assert.match(__CHARTS__, /value="100"/);
  assert.doesNotMatch(__CHARTS__, /style=/);
});

test('site facts: text from the data is escaped', () => {
  const { __CLIPS__ } = siteFacts(data);
  assert.match(__CLIPS__, /A &lt;fact&gt;/);
  assert.doesNotMatch(__CLIPS__, /<fact>/);
});
