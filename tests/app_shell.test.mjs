import test from 'node:test';
import assert from 'node:assert/strict';
import { savedPage, resolveAppearance } from '../static/app_shell.js';
import { homeState, latestReport } from '../static/home_view.js';

test('stored guide remains reachable, actions do not replace a persistent page', () => {
  for (const page of ['home','trainer','profile','review','guide']) assert.equal(savedPage(page),page);
  for (const action of ['card','settings','lab-score','about',null]) assert.equal(savedPage(action),'home');
});

test('manual theme wins over OS until system mode is restored', () => {
  assert.equal(resolveAppearance('light',true),'light');
  assert.equal(resolveAppearance('dark',false),'dark');
  assert.equal(resolveAppearance('system',true),'dark');
  assert.equal(resolveAppearance('system',false),'light');
});

test('home never assumes an unknown profile is unbound', () => {
  assert.equal(homeState({pending:true}),'pending');
  assert.equal(homeState({error:'offline'}),'compact');
  assert.equal(homeState({}),'onboarding');
  assert.equal(homeState({},null,true),'compact');
  assert.equal(homeState({profile:{nickname:'甲'}},null,true),'dashboard');
  assert.equal(homeState({pending:true},{summary:{rank:1}}),'dashboard');
});

test('home shares the same replay or latest valid public match it displays', () => {
  const row = {summary:{rank:2,score:32000}};
  const profile = {recent_matches:[{rank:1,end_time:1},{rank:4,end_time:2},{rank:0,end_time:3}]};
  assert.equal(latestReport(row,profile).options.row,row);
  assert.equal(latestReport(null,profile).summary.rank,4);
  assert.equal(latestReport(null,profile).options.profile,profile);
  assert.equal(profile.recent_matches[0].rank,1);
  assert.equal(latestReport(null,{nickname:'甲'}),null);
});
