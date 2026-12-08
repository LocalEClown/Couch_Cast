import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readJsonResponse } from './safeJson';

function mockResponse(body: string, contentType = 'application/json; charset=utf-8') {
  return {
    headers: new Headers(contentType ? { 'content-type': contentType } : undefined),
    text: async () => body,
  };
}

describe('readJsonResponse', () => {
  it('parses valid JSON responses cleanly', async () => {
    const res = mockResponse('{"count":1,"channels":[{"login":"esl_cs"}]}');
    const data = await readJsonResponse<{ count: number; channels: Array<{ login: string }> }>(res);
    assert.deepEqual(data, { count: 1, channels: [{ login: 'esl_cs' }] });
  });

  it('returns null instead of throwing when an HTML doctype page is returned', async () => {
    const htmlRes = mockResponse('<!doctype html><html><body>SPA</body></html>', 'text/html');
    assert.equal(await readJsonResponse(htmlRes), null);

    const mislabeledHtml = mockResponse('<!doctype html><html></html>', 'text/plain');
    assert.equal(await readJsonResponse(mislabeledHtml), null);
  });

  it('returns null on empty or malformed JSON bodies', async () => {
    assert.equal(await readJsonResponse(mockResponse('')), null);
    assert.equal(await readJsonResponse(mockResponse('{broken')), null);
  });
});
