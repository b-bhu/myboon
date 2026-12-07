/**
 * Unit tests for how Meteora sends through the connected wallet (#1083).
 *
 * An external wallet signs and sends in one call; an email or Google (Privy)
 * wallet only signs, so Meteora sends the signed bytes itself.
 *
 * Run: pnpm --filter hybrid-expo test:wallet
 *
 * Only the pure helper is imported. Whether Privy signs Meteora's real
 * transactions (including the position key's second signature) needs a money
 * test on a device; these tests do not claim it.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { meteoraContextWallet, sendFor, walletCanSend } from './meteora.wallet-send';

const SIGNED_BYTES = new Uint8Array([1, 2, 3]);

function signedTransaction() {
  return { serialize: () => SIGNED_BYTES };
}

function recordingConnection(result: string | Error = 'sig-from-send') {
  const sent: Uint8Array[] = [];
  return {
    sent,
    connection: {
      async sendRawTransaction(raw: Uint8Array) {
        sent.push(raw);
        if (result instanceof Error) throw result;
        return result;
      },
    },
  };
}

describe('walletCanSend', () => {
  it('is true with signAndSendTransaction only', () => {
    assert.equal(walletCanSend({ signAndSendTransaction: async () => 'sig' }), true);
  });

  it('is true with signTransaction only (an email or Google wallet)', () => {
    assert.equal(walletCanSend({ signAndSendTransaction: null, signTransaction: async (t) => t }), true);
  });

  it('is false with neither', () => {
    assert.equal(walletCanSend({ signAndSendTransaction: null, signTransaction: null }), false);
    assert.equal(walletCanSend({}), false);
  });
});

describe('sendFor', () => {
  it('uses signAndSendTransaction when present and never signs or sends itself', async () => {
    const { connection, sent } = recordingConnection();
    let signCalls = 0;
    const send = sendFor(
      {
        signAndSendTransaction: async () => 'external-sig',
        signTransaction: async (t) => { signCalls += 1; return t; },
      },
      connection,
    );
    assert.ok(send);
    assert.equal(await send('tx'), 'external-sig');
    assert.equal(signCalls, 0);
    assert.equal(sent.length, 0);
  });

  it('signs with the wallet, then sends the signed bytes once and returns the signature', async () => {
    const { connection, sent } = recordingConnection('sig-from-send');
    const signedInputs: unknown[] = [];
    const send = sendFor(
      {
        signAndSendTransaction: null,
        signTransaction: async (t) => { signedInputs.push(t); return signedTransaction(); },
      },
      connection,
    );
    assert.ok(send);
    assert.equal(await send('unsigned-tx'), 'sig-from-send');
    assert.deepEqual(signedInputs, ['unsigned-tx']);
    assert.equal(sent.length, 1);
    assert.equal(sent[0], SIGNED_BYTES);
  });

  it('returns null when the wallet can do neither', () => {
    const { connection } = recordingConnection();
    assert.equal(sendFor({ signAndSendTransaction: null, signTransaction: null }, connection), null);
  });

  it('a rejected signing passes through and nothing is sent', async () => {
    const { connection, sent } = recordingConnection();
    const rejection = new Error('User rejected the request');
    const send = sendFor(
      { signTransaction: async () => { throw rejection; } },
      connection,
    );
    assert.ok(send);
    await assert.rejects(() => send('tx'), (error) => error === rejection);
    assert.equal(sent.length, 0);
  });

  it('a failed send after signing passes through', async () => {
    const failure = new Error('blockhash not found');
    const { connection, sent } = recordingConnection(failure);
    const send = sendFor({ signTransaction: async () => signedTransaction() }, connection);
    assert.ok(send);
    await assert.rejects(() => send('tx'), (error) => error === failure);
    assert.equal(sent.length, 1);
  });
});

describe('meteoraContextWallet', () => {
  it('carries both signing calls and the wallet state', async () => {
    const wallet = meteoraContextWallet({
      connected: true,
      address: 'Wallet1111111111111111111111111111111111111',
      source: 'privy',
      signAndSendTransaction: null,
      signTransaction: async (t) => t,
    });
    assert.equal(wallet.connected, true);
    assert.equal(wallet.source, 'privy');
    assert.equal(wallet.isPreparing, false);
    assert.equal(wallet.signAndSendTransaction, null);
    assert.equal(await wallet.signTransaction?.('tx'), 'tx');
  });

  it('keeps an external wallet send and leaves signTransaction null when absent', async () => {
    const wallet = meteoraContextWallet({
      connected: true,
      address: 'Wallet2222222222222222222222222222222222222',
      source: 'mwa',
      isPreparing: false,
      signAndSendTransaction: async () => 'ext',
    });
    assert.equal(await wallet.signAndSendTransaction?.('tx'), 'ext');
    assert.equal(wallet.signTransaction, null);
  });
});
