import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ADVANCED_RESOURCE_GROUPS,
  FU_RULES,
  GLOSSARY,
  NEWBIE_RESOURCE_GROUPS,
  NEWBIE_TRAPS,
  VALID_RESOURCE_SOURCES,
} from '../static/guide_data.js';

const FORBIDDEN_UNVERIFIED_DOMAINS = [
  'riichi.wiki',
  'moegirl.org.cn',
  'mahjong.ssttkkl.top',
  'mahjong-utils.ssttkkl.top',
  'tenhou.net',
  'BV1aw411m7k6',
  '204032021966673123',
];

test('guide_data verified external links are unique HTTPS URLs with valid tags and descriptions', () => {
  const validSources = new Set(VALID_RESOURCE_SOURCES);
  const seenIds = new Set();
  const seenUrls = new Set();
  const allGroups = [...NEWBIE_RESOURCE_GROUPS, ...ADVANCED_RESOURCE_GROUPS];
  assert.ok(NEWBIE_RESOURCE_GROUPS.length >= 2);
  assert.ok(ADVANCED_RESOURCE_GROUPS.length >= 3);

  for (const group of allGroups) {
    assert.ok(group.id && group.title && group.items.length >= 2);
    for (const item of group.items) {
      assert.ok(item.id && !seenIds.has(item.id), `duplicate/empty resource id: ${item.id}`);
      seenIds.add(item.id);
      assert.ok(item.title && item.desc, `missing title/desc: ${item.id}`);
      assert.ok(validSources.has(item.source), `invalid source tag: ${item.source}`);
      assert.ok(item.url.startsWith('https://'), `non-https URL: ${item.url}`);
      assert.ok(!seenUrls.has(item.url), `duplicate URL: ${item.url}`);
      seenUrls.add(item.url);
      for (const bad of FORBIDDEN_UNVERIFIED_DOMAINS) {
        assert.equal(item.url.includes(bad), false, `unverified/dead link included: ${item.url}`);
      }
    }
  }
  assert.equal(seenUrls.size, 21);
});

test('guide_data glossary, fu rules, and newbie traps remain complete', () => {
  assert.ok(GLOSSARY.length >= 25);
  const terms = new Set();
  for (const g of GLOSSARY) {
    assert.ok(g.term && !terms.has(g.term), `duplicate/empty term: ${g.term}`);
    terms.add(g.term);
    assert.ok(g.alias && g.category && g.desc);
  }
  assert.ok(FU_RULES.length >= 4);
  for (const sec of FU_RULES) {
    assert.ok(sec.title && sec.items.length >= 3);
  }
  assert.equal(NEWBIE_TRAPS.length, 2);
});
