import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  isChannelFollowed,
  isLoginInList,
  mergeFollowedLogins,
  normalizeLogin,
} from './followState';

describe('followState helpers', () => {
  it('normalizes and matches logins case-insensitively', () => {
    assert.equal(normalizeLogin('  ESL_CS '), 'esl_cs');
    assert.equal(normalizeLogin(null), '');
    assert.equal(isLoginInList(['esl_cs', 'Monstercat'], '  monstercat '), true);
    assert.equal(isLoginInList(['esl_cs'], 'shroud'), false);
  });

  it('merges local followed logins with Twitch OAuth followed channels without duplicates', () => {
    const merged = mergeFollowedLogins(
      ['ESL_CS', 'xqc'],
      [{ login: 'caedrel' }, { login: 'esl_cs' }],
      ['caedrel']
    );
    assert.deepEqual(merged, ['esl_cs', 'xqc']);

    const mergedAll = mergeFollowedLogins(
      ['esl_cs'],
      [{ login: 'Caedrel' }, { login: 'tarik' }]
    );
    assert.deepEqual(mergedAll, ['caedrel', 'tarik', 'esl_cs']);
  });

  it('resolves PlayerView and modal follow status from local, OAuth, and channel flags cleanly', () => {
    const oauthList = [{ login: 'caedrel' }];
    const localList = ['ESL_CS'];

    assert.equal(
      isChannelFollowed({ login: 'esl_cs' }, localList, oauthList),
      true
    );
    assert.equal(
      isChannelFollowed({ login: 'Caedrel' }, localList, oauthList),
      true
    );
    assert.equal(
      isChannelFollowed({ login: 'someone_else', isAccountFollow: true }, localList, []),
      true
    );
    assert.equal(
      isChannelFollowed({ login: 'caedrel' }, localList, oauthList, ['caedrel']),
      false
    );
    assert.equal(
      isChannelFollowed({ login: 'shroud' }, localList, oauthList),
      false
    );
  });
});
