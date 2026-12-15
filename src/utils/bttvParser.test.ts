import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeNextGridIndex,
  formatViewerCount,
  getEmoteProviderLabel,
  isMentioningUser,
  parseIrcChatEvent,
  parseIrcMessage,
  resolveLocalHlsManifestUrls,
  selectHlsLevelForQuality,
  tokenizeChatMessage,
  validateChannelLogin,
} from './bttvParser.ts';
import { buildBttvLookupMap, DEFAULT_BTTV_EMOTES } from '../data/bttvCatalog.ts';
import { createTarArchive } from './tarBuilder.ts';

test('validateChannelLogin accepts handles, @handles, and twitch.tv URLs', () => {
  assert.deepEqual(validateChannelLogin('Monstercat'), { valid: true, login: 'monstercat' });
  assert.deepEqual(validateChannelLogin('@ESL_CS'), { valid: true, login: 'esl_cs' });
  assert.deepEqual(validateChannelLogin('https://www.twitch.tv/GamesDoneQuick/videos'), {
    valid: true,
    login: 'gamesdonequick',
  });
});

test('validateChannelLogin rejects empty or malformed input', () => {
  assert.equal(validateChannelLogin('').valid, false);
  assert.equal(validateChannelLogin('a').valid, false);
  assert.equal(validateChannelLogin('bad handle!').valid, false);
});

test('parseIrcMessage extracts IRCv3 tags, badges, color, and message text', () => {
  const sample =
    '@badge-info=;badges=moderator/1,subscriber/12;color=#1E90FF;display-name=FedoraTV;emotes=25:0-4;id=abc-123 :fedoratv!fedoratv@fedoratv.tmi.twitch.tv PRIVMSG #monstercat :Kappa CatJAM 1080p60!';
  const parsed = parseIrcMessage(sample);
  assert.ok(parsed);
  assert.equal(parsed.channel, 'monstercat');
  assert.equal(parsed.username, 'FedoraTV');
  assert.equal(parsed.color, '#1E90FF');
  assert.deepEqual(parsed.badges, ['moderator', 'subscriber']);
  assert.equal(parsed.text, 'Kappa CatJAM 1080p60!');
  assert.equal(parsed.twitchEmotesTag, '25:0-4');
});

test('parseIrcMessage ignores PING and non-PRIVMSG frames', () => {
  assert.equal(parseIrcMessage('PING :tmi.twitch.tv'), null);
  assert.equal(parseIrcMessage(':justinfan123!justinfan123@justinfan123.tmi.twitch.tv JOIN #nasa'), null);
});

test('tokenizeChatMessage parses Twitch emotes (Unicode-safe) and BTTV/7TV emotes with invisible bypass chars', () => {
  const map = buildBttvLookupMap(DEFAULT_BTTV_EMOTES, { enableGlobal: true, enableChannel: true });
  const tokens = tokenizeChatMessage('🔥 Kappa CatJAM\u{E0000} PogU\u2060\ufe0f Pepega nice', map, '25:2-6', 'xQc');

  const twitchToken = tokens.find((t) => t.type === 'twitch-emote');
  assert.ok(twitchToken && twitchToken.type === 'twitch-emote');
  assert.equal(twitchToken.code, 'Kappa');
  assert.equal(twitchToken.channelName, 'xQc');

  const bttvTokens = tokens.filter((t) => t.type === 'bttv');
  assert.equal(bttvTokens.length, 3);
  assert.equal(bttvTokens[0].type === 'bttv' && bttvTokens[0].emote.code, 'CatJAM');
  assert.equal(bttvTokens[1].type === 'bttv' && bttvTokens[1].emote.code, 'PogU');
  assert.equal(bttvTokens[2].type === 'bttv' && bttvTokens[2].emote.code, 'Pepega');
  assert.equal(
    bttvTokens[2].type === 'bttv' && bttvTokens[2].emote.id,
    '5aca62163e290877a25481ad'
  );
});

test('getEmoteProviderLabel formats provider names clearly for Chatterino tooltips', () => {
  assert.equal(getEmoteProviderLabel('twitch'), 'Twitch');
  assert.equal(getEmoteProviderLabel('bttv'), 'BetterTTV');
  assert.equal(getEmoteProviderLabel('7tv'), '7TV');
  assert.equal(getEmoteProviderLabel('ffz'), 'FrankerFaceZ');
});

test('formatViewerCount formats compactly', () => {
  assert.equal(formatViewerCount(842), '842');
  assert.equal(formatViewerCount(12840), '12.8K');
  assert.equal(formatViewerCount(1_250_000), '1.3M');
});

test('computeNextGridIndex moves cleanly in 10-foot D-pad grid', () => {
  assert.equal(computeNextGridIndex(0, 'ArrowRight', 5, 3), 1);
  assert.equal(computeNextGridIndex(0, 'ArrowDown', 5, 3), 3);
  assert.equal(computeNextGridIndex(3, 'ArrowUp', 5, 3), 0);
  assert.equal(computeNextGridIndex(4, 'ArrowDown', 5, 3), 4);
  assert.equal(computeNextGridIndex(0, 'ArrowLeft', 5, 3), 0);
});

test('selectHlsLevelForQuality picks matching 1080p60, 720p60, 480p, 360p, and auto levels', () => {
  const levels = [
    { height: 160, frameRate: 30, bitrate: 200_000 },
    { height: 360, frameRate: 30, bitrate: 600_000 },
    { height: 480, frameRate: 30, bitrate: 1_200_000 },
    { height: 720, frameRate: 60, bitrate: 3_500_000 },
    { height: 1080, frameRate: 30, bitrate: 4_500_000 },
    { height: 1080, frameRate: 60, bitrate: 6_500_000 },
  ];
  assert.equal(selectHlsLevelForQuality(levels, '1080p60'), 5);
  assert.equal(selectHlsLevelForQuality(levels, '1080p30'), 4);
  assert.equal(selectHlsLevelForQuality(levels, '720p60'), 3);
  assert.equal(selectHlsLevelForQuality(levels, '480p'), 2);
  assert.equal(selectHlsLevelForQuality(levels, '360p'), 1);
  assert.equal(selectHlsLevelForQuality(levels, 'auto'), -1);
});

test('createTarArchive produces a valid 512-byte-aligned USTAR archive', () => {
  const bytes = createTarArchive([
    { name: 'couchcast/test.txt', content: 'Hello Fedora Flatpak\n', mode: 0o644 },
  ]);
  assert.equal(bytes.length % 512, 0);
  assert.ok(bytes.length >= 2048);
  const magic = new TextDecoder().decode(bytes.slice(257, 262));
  assert.equal(magic, 'ustar');
});

test('resolveLocalHlsManifestUrls resolves root-relative proxy URLs against origin', () => {
  const sample = '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=6000000\n/api/twitch/variant?u=abc\n';
  const resolved = resolveLocalHlsManifestUrls(sample, 'https://example.run.app');
  assert.equal(
    resolved,
    '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=6000000\nhttps://example.run.app/api/twitch/variant?u=abc\n'
  );
});

test('parseIrcChatEvent parses mystery gift subs, resubs, announcements, hype trains, and pinned comments', () => {
  const now = 1_700_000_000_000;

  const giftSub = parseIrcChatEvent(
    '@display-name=CouchFan;id=gift-1;msg-id=submysterygift;msg-param-mass-gift-count=10;msg-param-sender-count=50;msg-param-sub-plan=1000 :tmi.twitch.tv USERNOTICE #xqc',
    now
  );
  assert.ok(giftSub);
  assert.equal(giftSub.kind, 'gift-sub');
  assert.equal(giftSub.badgeText, '10 GIFTED');
  assert.match(giftSub.title, /CouchFan gifted 10 Tier 1 Subs!/);

  const announcement = parseIrcChatEvent(
    '@display-name=ModBot;id=ann-1;msg-id=announcement :tmi.twitch.tv USERNOTICE #xqc :Tournament finals start in 10 minutes!',
    now
  );
  assert.ok(announcement);
  assert.equal(announcement.kind, 'announcement');
  assert.equal(announcement.title, 'Tournament finals start in 10 minutes!');

  const hypeTrain = parseIrcChatEvent(
    '@display-name=Twitch;id=ht-1;msg-id=hypetrain;system-msg=Hype\\sTrain\\sLevel\\s4\\shas\\sstarted! :tmi.twitch.tv USERNOTICE #xqc',
    now
  );
  assert.ok(hypeTrain);
  assert.equal(hypeTrain.kind, 'hype-train');
  assert.equal(hypeTrain.badgeText, 'HYPE LVL 4');
  assert.equal(hypeTrain.title, 'Hype Train Level 4 has started!');

  const pinned = parseIrcChatEvent(
    '@display-name=BigFan;id=pin-1;pinned-chat-paid-amount=500;pinned-chat-paid-currency=USD;pinned-chat-paid-exponent=2 :bigfan!bigfan@bigfan.tmi.twitch.tv PRIVMSG #xqc :Best stream all week!',
    now
  );
  assert.ok(pinned);
  assert.equal(pinned.kind, 'pinned');
  assert.equal(pinned.title, 'Best stream all week!');
  assert.match(pinned.badgeText || '', /\$5\.00/);
});

test('parseIrcMessage parses highlighted messages, gigantified emotes, bits cheers, and USERNOTICE subs/gift subs', () => {
  const highlighted = parseIrcMessage(
    '@color=#FF00FF;display-name=HighlightUser;id=hl-1;msg-id=highlighted-message :highlightuser!highlightuser@highlightuser.tmi.twitch.tv PRIVMSG #xqc :Notice me!'
  );
  assert.ok(highlighted);
  assert.equal(highlighted.kind, 'highlighted');
  assert.equal(highlighted.highlightLabel, 'Highlighted Message');

  const gigantified = parseIrcMessage(
    '@display-name=BigEmote;emotes=25:6-10;id=gig-1;msg-id=gigantified-emote-message :bigemote!bigemote@bigemote.tmi.twitch.tv PRIVMSG #xqc :hello Kappa'
  );
  assert.ok(gigantified);
  assert.equal(gigantified.kind, 'gigantified');
  assert.equal(gigantified.isGigantified, true);

  const cheer = parseIrcMessage(
    '@bits=25;display-name=CheerFan;id=bit-1 :cheerfan!cheerfan@cheerfan.tmi.twitch.tv PRIVMSG #xqc :Cheer25 great stream!'
  );
  assert.ok(cheer);
  assert.equal(cheer.kind, 'cheer');
  assert.equal(cheer.bits, 25);
  assert.equal(cheer.highlightLabel, '25 Bits');

  const resub = parseIrcMessage(
    '@display-name=LoyalSub;emotes=25:10-14;id=sub-1;login=loyalsub;msg-id=resub;msg-param-cumulative-months=14;msg-param-sub-plan=1000;system-msg=LoyalSub\\ssubscribed\\sat\\sTier\\s1. :tmi.twitch.tv USERNOTICE #xqc :14 months Kappa'
  );
  assert.ok(resub);
  assert.equal(resub.kind, 'sub');
  assert.equal(resub.systemText, 'LoyalSub subscribed at Tier 1.');
  assert.equal(resub.text, '14 months Kappa');
  assert.equal(resub.highlightLabel, 'Tier 1 · 14 Months');

  const sharedGift = parseIrcMessage(
    '@display-name=SharedGifter;id=sg-1;login=sharedgifter;msg-id=sharedchatnotice;source-msg-id=subgift;msg-param-recipient-display-name=LuckyUser;msg-param-sub-plan=1000 :tmi.twitch.tv USERNOTICE #xqc'
  );
  assert.ok(sharedGift);
  assert.equal(sharedGift.kind, 'gift-sub');
  assert.match(sharedGift.systemText || '', /SharedGifter gifted a Tier 1 Sub to LuckyUser/);
});

test('isMentioningUser, parseIrcMessage, and parseIrcChatEvent detect username, @mention, direct replies, and low-bit cheers', () => {
  const now = 1_700_000_000_000;

  assert.deepEqual(isMentioningUser('hey @AlexLiver12 nice clip!', 'alexliver12'), {
    mentioned: true,
    isDirectReply: false,
  });
  assert.deepEqual(isMentioningUser('alexliver12 what game is this?', 'alexliver12'), {
    mentioned: true,
    isDirectReply: false,
  });
  assert.deepEqual(isMentioningUser('alexliver123 is someone else', 'alexliver12'), {
    mentioned: false,
    isDirectReply: false,
  });

  const replyLine =
    '@display-name=Chatter;id=rep-1;reply-parent-display-name=AlexLiver12;reply-parent-msg-body=what\\sa\\splay;reply-parent-user-login=alexliver12 :chatter!chatter@chatter.tmi.twitch.tv PRIVMSG #xqc :totally agree!';
  const parsedReply = parseIrcMessage(replyLine, 'alexliver12');
  assert.ok(parsedReply);
  assert.equal(parsedReply.isMention, true);
  assert.equal(parsedReply.isDirectReply, true);
  assert.equal(parsedReply.replyTo?.username, 'AlexLiver12');
  assert.equal(parsedReply.replyTo?.messageBody, 'what a play');

  const replyBanner = parseIrcChatEvent(replyLine, now, 'alexliver12');
  assert.ok(replyBanner);
  assert.equal(replyBanner.kind, 'mention');
  assert.equal(replyBanner.badgeText, 'REPLY TO YOU');
  assert.equal(replyBanner.title, 'Chatter replied to you');

  const smallCheer = parseIrcChatEvent(
    '@bits=10;display-name=MiniCheer;id=bit-10 :minicheer!minicheer@minicheer.tmi.twitch.tv PRIVMSG #xqc :Cheer10 gg',
    now,
    'alexliver12'
  );
  assert.ok(smallCheer);
  assert.equal(smallCheer.kind, 'cheer');
  assert.equal(smallCheer.badgeText, '10 BITS');

  const sharedGiftEvt = parseIrcChatEvent(
    '@display-name=SharedGifter;id=sg-2;msg-id=sharedchatnotice;source-msg-id=subgift;msg-param-recipient-display-name=LuckyUser;msg-param-sub-plan=1000 :tmi.twitch.tv USERNOTICE #xqc',
    now,
    'alexliver12'
  );
  assert.ok(sharedGiftEvt);
  assert.equal(sharedGiftEvt.kind, 'gift-sub');

  const verboseResubEvt = parseIrcChatEvent(
    '@display-name=LongSub;id=rs-long;msg-id=resub;msg-param-cumulative-months=36;msg-param-sub-plan=1000;system-msg=LongSub\\ssubscribed\\sat\\sTier\\s1.\\sThey\\shave\\ssubscribed\\sfor\\s36\\smonths,\\scurrently\\son\\sa\\s36\\smonth\\sstreak! :tmi.twitch.tv USERNOTICE #xqc :This is an extremely long celebratory resub message that keeps going well past sixty four characters to test clean ellipsis truncation!',
    now
  );
  assert.ok(verboseResubEvt);
  assert.equal(verboseResubEvt.badgeText, '36M SUB');
  assert.equal(verboseResubEvt.title, 'LongSub resubbed (36m · Tier 1)');
  assert.ok((verboseResubEvt.subtitle?.length ?? 0) <= 64);
  assert.ok(verboseResubEvt.subtitle?.endsWith('…'));

  const selfLine =
    '@display-name=AlexLiver12;id=self-1 :alexliver12!alexliver12@alexliver12.tmi.twitch.tv PRIVMSG #xqc :Hello from my couch!';
  const parsedSelf = parseIrcMessage(selfLine, 'AlexLiver12');
  assert.ok(parsedSelf);
  assert.equal(parsedSelf.isSelf, true);
  assert.equal(parsedSelf.isMention, undefined);
});
