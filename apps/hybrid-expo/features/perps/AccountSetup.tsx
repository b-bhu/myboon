import { allowsEntry, requireEntry } from '@/lib/app-availability';
import HoldToConfirm from '@/components/ui/HoldToConfirm';
import { rememberPreview, resumePreview, forgetPreview, sol } from './registrationPreview';
import { useLayoutEffect, useRef, useState } from 'react';
import { Modal, Pressable, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { fetchWithTimeout, resolveApiBaseUrl } from '@/lib/api';
import { useWallet } from '@/hooks/useWallet';
import { PHOENIX_API_PATH } from './phoenix.api';
import { tradeConnection } from './trade/client';
import { registrationTransaction, signRegistration, type Registration } from './registration';
import { SheetHeading } from './SheetHeading';
import { METEORA_COLORS as c } from '../meteora/meteora.theme';
import { accountAction } from './accountAction';
import type { Account } from './profile/contract';
import type { Sign } from './trade/execution';

async function request(authority: string, transaction?: string) {
  requireEntry('phoenix');
  const response = await fetchWithTimeout(
    resolveApiBaseUrl() + PHOENIX_API_PATH + '/v2/' + (transaction ? 'submit' : 'registration'),
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(transaction ? { authority, transaction } : { authority, requireReferral: true }),
    },
  );
  const body = await response.json();
  if (!response.ok || (!transaction && body.status === 'reconcile')) throw Error(body.code || 'RECONCILE');
  return body;
}

export function AccountSetup({ data, onClose }: { data: Account; onClose: () => void }) {
  return allowsEntry('phoenix') ? <SetupForm data={data} onClose={onClose} /> : null;
}

function SetupForm({ data, onClose }: { data: Account; onClose: () => void }) {
  const wallet = useWallet(),
    owner = data.authority;
  const insets = useSafeAreaInsets();
  const [plan, setPlan] = useState<Registration | undefined>(() => resumePreview(data));
  const started = useRef(false);
  const [error, setError] = useState('');
  const [waiting, setWaiting] = useState(false);
  const live = useRef(false),
    lock = useRef(false);
  const missing = data.status === 'unregistered';
  useLayoutEffect(() => {
    live.current = true;
    // Opening the sheet only requests an unsigned fee estimate. Signing is
    // reachable exclusively from the completed hold below.
    if (!started.current && !plan) {
      started.current = true;
      void proceed(false);
    }
    return () => {
      live.current = false;
    };
  }, []);
  async function proceed(confirmed: boolean) {
    if (lock.current || confirmed !== !!plan || !live.current) return;
    if (wallet.address !== owner || !wallet.signTransaction) {
      setError('Check your connected Solana wallet before continuing.');
      return;
    }
    lock.current = true;
    setWaiting(true);
    let submitted = false;
    try {
      if (!plan) {
        const body = await request(owner);
        if (body.status === 'ready') {
          if (live.current) onClose();
          return;
        }
        if (body.kind !== 'referral' || !body.referralCode?.trim()) throw Error('REFERRAL_UNAVAILABLE');
        registrationTransaction(body, owner, missing);
        rememberPreview(data, body);
        if (live.current) setPlan(body);
      } else {
        const tx = registrationTransaction(plan, owner, missing);
        const rpc = tradeConnection(wallet.connection);
        if ((await rpc.getBlockHeight('confirmed')) >= plan.expiry) throw Error('expired');
        if (!live.current) return;
        requireEntry('phoenix');
        const wire = await signRegistration(tx, wallet.signTransaction as Sign);
        if ((await rpc.getBlockHeight('confirmed')) >= plan.expiry) throw Error('expired');
        if (!live.current) return;
        forgetPreview(plan);
        submitted = true;
        await request(owner, wire);
        if (live.current) onClose();
      }
    } catch (e) {
      if (!live.current) return;
      const code = e instanceof Error ? e.message : '';
      const diagnostic = /^[A-Z_]{3,64}$/.test(code)
        ? code
        : code === 'Unexpected trader'
          ? 'TRADER_MISMATCH'
          : code === 'Unexpected activation'
            ? 'ACTIVATION_MISMATCH'
            : code === 'Unexpected Phoenix registration'
              ? 'INVALID_REGISTRATION'
              : e instanceof Error
                ? e.name
                : 'UNKNOWN';
      if (plan && code === 'expired') forgetPreview(plan);
      const reason =
        code === 'expired'
          ? 'This fee estimate has expired. Reopen the account setup to get a new one.'
          : code.includes('REFERRAL')
            ? 'Phoenix account setup is unavailable. Please try again later.'
            : submitted
              ? 'Submission needs confirmation. Check your account before trying again.'
              : code === 'REGISTRATION_SIMULATION_FAILED'
                ? 'Phoenix could not prepare registration. Check your SOL balance for rent and fees.'
                : plan
                  ? 'Registration was not submitted. Check your account before trying again.'
                  : 'Could not prepare registration. Check your account and try again.';
      setError(__DEV__ ? reason + ' (' + diagnostic + ')' : reason);
    } finally {
      lock.current = false;
      if (live.current) setWaiting(false);
    }
  }
  const total = plan ? sol(String(BigInt(plan.rentLamports) + BigInt(plan.feeLamports))) : '';
  const amount = { color: c.text, fontWeight: '700' as const };
  return (
    <Modal transparent visible animationType="slide" onRequestClose={onClose}>
      <View style={{ flex: 1, justifyContent: 'flex-end', backgroundColor: '#00131d99' }}>
        <Pressable accessible={false} onPress={onClose} style={{ flex: 1 }} />
        <View
          style={{
            maxHeight: '90%',
            backgroundColor: c.surface,
            borderTopLeftRadius: 24,
            borderTopRightRadius: 24,
            borderWidth: 1,
            borderColor: c.border,
            paddingHorizontal: 18,
            paddingBottom: Math.max(18, insets.bottom),
          }}
        >
          <SheetHeading title="Phoenix" close={onClose} />
          <ScrollView contentContainerStyle={{ gap: 12, paddingTop: 8 }}>
            <Text style={{ fontSize: 22, fontWeight: '700', color: c.text }}>{accountAction(data)}</Text>
            {error ? (
              <>
                <Text accessibilityRole="alert" style={{ color: c.textDim, lineHeight: 22 }}>
                  {error}
                </Text>
                <Pressable
                  accessibilityRole="button"
                  onPress={onClose}
                  style={{ minHeight: 50, alignItems: 'center', justifyContent: 'center' }}
                >
                  <Text style={{ color: c.accent, fontWeight: '700' }}>Check account</Text>
                </Pressable>
              </>
            ) : !plan ? (
              <Text
                accessibilityLiveRegion="polite"
                style={{ color: c.textDim, fontSize: 16, lineHeight: 24, paddingBottom: 20 }}
              >
                Checking the cost in SOL…
              </Text>
            ) : (
              <>
                <Text style={{ color: c.textDim, fontSize: 16, lineHeight: 24, marginBottom: 10 }}>
                  {BigInt(plan.rentLamports) > 0 ? (
                    <>
                      Opening your account will set aside <Text style={amount}>{sol(plan.rentLamports)}</Text>{' '}
                      for account rent. You’ll also pay a network fee of{' '}
                      <Text style={amount}>{sol(plan.feeLamports)}</Text>.
                    </>
                  ) : (
                    <>
                      You’ll pay a network fee of <Text style={amount}>{sol(plan.feeLamports)}</Text> to{' '}
                      {missing ? 'open' : 'activate'} your account.
                    </>
                  )}
                </Text>
                <HoldToConfirm
                  walletHeight={60}
                  label={waiting ? 'Waiting for confirmation…' : 'Hold to sign and submit'}
                  secondaryText={'Total ' + total}
                  eligible={!waiting && wallet.address === owner && !!wallet.signTransaction}
                  intentKey={plan.unsignedTransaction}
                  busy={waiting}
                  onConfirm={() => {
                    if (plan && !waiting) void proceed(true);
                  }}
                />
              </>
            )}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}
