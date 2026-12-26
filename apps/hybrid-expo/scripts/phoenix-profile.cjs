// Offline route checks. React Native Web host, in-memory navigation, fixture-only requests.
const { chromium } = require('@playwright/test');
const { build } = require(require.resolve('esbuild', { paths: [require.resolve('tsx')] }));
const assert = require('node:assert/strict');
const fs = require('node:fs'),
  path = require('node:path');
const dir = process.env.PROFILE_RENDER_DIR;
if (dir) fs.mkdirSync(dir, { recursive: true });
const adapters = {
  'react-native': `export * from "react-native-web"
  import React from "react";import * as rn from "react-native-web"
  const listeners=new Set()
  export const AppState={currentState:'active',addEventListener:(_,cb)=>{listeners.add(cb);return {remove:()=>listeners.delete(cb)}}}
  window.appState=state=>{AppState.currentState=state;listeners.forEach(f=>f(state))}
  export const useWindowDimensions=()=>({...rn.useWindowDimensions(),fontScale:window.scale||1})
  export const Text=React.forwardRef((p,r)=>{
    const style=rn.StyleSheet.flatten(p.style)||{}
    return React.createElement(rn.Text,{...p,style:window.scale?[style,{fontSize:(style.fontSize||14)*window.scale}]:p.style,ref:r})
  })`,
  'expo-router': 'export const useRouter=()=>window.router,useLocalSearchParams=()=>window.params',
  '@react-navigation/native':
    'import {useContext} from "react";export const useIsFocused=()=>useContext(window.Focus)',
  'react-native-safe-area-context': 'export const useSafeAreaInsets=()=>window.insets',
  'expo-image': 'export const Image=()=>null',
  '@expo/vector-icons/MaterialIcons': `import React from 'react';export default ({name,color,size})=>React.createElement('span',{style:{fontSize:size,color}},({'arrow-back':'←','arrow-upward':'↑','arrow-downward':'↓',visibility:'◉','visibility-off':'⊘','expand-more':'⌄','expand-less':'⌃','person-outline':'◎'})[name]||'')`,
  '@/features/wallet/components/ConnectionSheet': 'export const ConnectionSheet=()=>null',
  '@/features/wallet/components/MovePanel': `import React from 'react';export function MovePanel({prefill}){React.useEffect(()=>{window.moves.push(prefill)},[]);return null}`,
  '@/components/ui/ActionTray': `import React from 'react';export const ActionTray=({children,onDismiss})=>React.createElement('button',{onClick:onDismiss},'Dismiss Move',children)`,
  '@/features/wallet/move/move-run-store':
    'export const subscribeMoveRun=()=>()=>{}, moveRunSnapshot=()=>window.run,dismissMoveRun=async()=>{window.run={};window.render()}',
  '@/features/chain/usePrivyEvmWallet': 'export const usePrivyEvmWallet=()=>({})',
  '@/hooks/usePolymarketWallet': 'export const usePolymarketWallet=()=>({})',
  '@/hooks/useWallet': 'export const useWallet=()=>window.wallet',
  '@/lib/api':
    'export const resolveApiBaseUrl=()=>"https://fixture.invalid",fetchWithTimeout=(...args)=>window.intercept(...args)',
  '../../feed/use-replay': 'export const subscribeHistory=()=>{}',
  './PhoenixTrade': 'export const PhoenixTrade=()=>null',
  './PhoenixPriceChart':
    'import React from "react";export const PhoenixPriceChart=()=>React.createElement("input",{placeholder:"Chart and Feed context"})',
  '@react-native-async-storage/async-storage': 'export default {getItem:()=>null,setItem:()=>{}}',
  'react-native-reanimated': `
 import {View,Text} from 'react-native';import {useRef} from 'react';
 const chain=new Proxy(()=>chain,{get:()=>chain});
 export const ReduceMotion=chain,Easing=chain,FadeIn=chain,FadeOut=chain,FadeInUp=chain,useEvent=()=>null,useAnimatedProps=f=>f(),useSharedValue=v=>useRef({value:v}).current,runOnJS=f=>f,useAnimatedStyle=f=>f(),useReducedMotion=()=>true,withTiming=v=>v,withRepeat=v=>v;
 export default {View,Text,createAnimatedComponent:c=>c}
 `,
};
const input = `
import React from 'react'
import {createRoot} from 'react-dom/client'
import {AccessibilityInfo} from 'react-native'
import Profile from './app/markets/phoenix/profile'
import Discovery from './app/markets/phoenix'
import {PhoenixMarketDetailScreen} from './features/perps/PhoenixMarketDetailScreen'
import {authority,other} from './features/perps/trade/fixture'
import {fixture,precision,midnight,timeline,events} from './features/perps/profile/fixtures'
import {Buffer} from 'buffer'
window.Buffer=Buffer
AccessibilityInfo.setAccessibilityFocus=()=>{}
window.insets={top:0,bottom:0}
window.run={}
const clock=Date.now
window.shift=0
Date.now=()=>clock()+window.shift
window.wallet={connected:true,address:authority,sessionKey:'A',source:'mwa',signAndSendTransaction(){throw Error('Forbidden')}}
const names=['X','Y']
const markets=names.map(venueSymbol=>({venueSymbol,symbol:venueSymbol+'-PERP',marketId:'phoenix:'+venueSymbol,metadata:{marketPubkey:venueSymbol},precision,latestMark:100,markPrice:130,statsAsOfMs:Date.now(),windows:{'24h':{volumeUsd:120000,changePct:1}}}))
window.params={}
window.moves=[]
window.requests=[]
window.events=events;window.timeline=timeline
window.markets=markets
window.account=fixture(authority)
window.replies=[]
window.intercept=async(url,options)=>{
 const u=new URL(url),p=u.pathname,period=u.searchParams.get('period')
 let data,status=200
 if(p.endsWith('/discovery'))data={catalogAsOfMs:Date.now(),seriesStepMs:3600000,comparisonAsOfMs:Date.now(),markets}
 else if(p.includes('/markets/'))data=markets.find(m=>p.endsWith('/'+m.venueSymbol))
 else if(p.includes('/accounts/')){
 if(options.method!=='GET'||options.cache!=='no-store'||!p.includes('/v2/accounts/'+wallet.address))throw Error('Unexpected private request')
 const suffix=p.split(wallet.address)[1]+u.search
 requests.push(suffix)
 const coverage={status:'partial',reasons:[],flight:{reasons:[]}}
 if(period){
 status=window.chartFail?503:200
 const points=period==='3M'?timeline.map(p=>({...p,pnlUsd:'-4.60'})):timeline
 data={scope:'authority',period,points,summary:points.at(-1),effective:{start:midnight,end:midnight+600000},asOf:midnight+600000,coverage:{...coverage,reasons:window.gap?['bucket_gap_or_overlap']:[],flight:{reasons:['portfolio_0_only']}},...window.chart}
 if(window.hold===period)await new Promise(r=>window.release=r)
 }else if(p.endsWith('/history')){
 const next=replies.shift()||{}
 status=next.status||200
 data={scope:'portfolio_0',nextCursor:null,coverage,rows:events,...next}
 }else {data=account;status=window.fail?503:200;if(window.delay)await new Promise(r=>window.releaseAccount=r)}
 }else data=[]
 return {ok:status===200,status,text:async()=>JSON.stringify(data),json:async()=>structuredClone(data)}
}
const root=createRoot(document.querySelector('#app'))
window.Focus=React.createContext(true)
const stack=['profile']
window.mount=(name,params={})=>{stack.splice(0,stack.length,name);window.params=params;render()}
window.router={dismissTo(path){window.destination=path},canGoBack:()=>stack.length>1,back(){stack.pop();render()},push({pathname,params}){window.params=params;stack.push(pathname.endsWith('/profile')?'profile':'detail');render()},replace(){mount('discovery')}}
window.render=()=>root.render(<>{stack.map((name,i)=><Focus.Provider key={name+i} value={stack.length===i+1}><div style={{display:stack.length===i+1?'flex':'none',flex:1,flexDirection:'column',minHeight:0}}>{name==='profile'?<Profile/>:name==='detail'?<PhoenixMarketDetailScreen symbol="X-PERP" marketId="phoenix:X"/>:<Discovery/>}</div></Focus.Provider>)}</>)
window.switchWallet=()=>{window.wallet={...wallet,address:other,sessionKey:'B'};window.account={...fixture(other),equityUsd:777};render()}
render()
`;
// Build the same unsigned packets as the API, with inert accounts and no RPC.
async function registrationFixture(owner, missing) {
  const sdk = require(
    require.resolve('@ellipsis-labs/rise', { paths: [path.resolve('../../packages/api')] }),
  );
  const built = await sdk.buildReferralActivationTransaction({
    traderAuthority: owner,
    referralCode: 'fixture',
    includeRegisterTrader: missing,
    recentBlockhash: '11111111111111111111111111111111',
    permission: {
      trader_onboarder: sdk.EMBER_PROGRAM_ADDRESS,
      permission_account: sdk.FLAME_PROGRAM_ADDRESS,
    },
    exchangeAccounts: {
      phoenixProgramAddress: sdk.PHOENIX_PROGRAM_ADDRESS,
      logAuthorityAddress: sdk.PHOENIX_LOG_AUTHORITY_ADDRESS,
      globalConfigurationAddress: sdk.PHOENIX_GLOBAL_CONFIGURATION_ADDRESS,
      globalTraderIndex: [sdk.FLICKER_PROGRAM_ADDRESS],
      activeTraderBuffer: [sdk.HAWKEYE_PROGRAM_ADDRESS],
    },
  });
  return {
    feePayer: owner,
    feeLamports: '10000',
    rentLamports: missing ? '20000' : '0',
    expiry: 500,
    kind: 'referral',
    referralCode: 'fixture',
    requiredSigners: Object.keys(built.transaction.signatures),
    unsignedTransaction: built.unsignedTransactionBase64,
  };
}
async function run() {
  const js = await build({
    stdin: { contents: input, resolveDir: process.cwd(), loader: 'tsx' },
    banner: { js: 'window.process={env:{},browser:true};' },
    logLevel: 'error',
    bundle: true,
    write: false,
    jsx: 'automatic',
    define: { __DEV__: 'false', 'process.env.NODE_ENV': '"production"', global: 'window' },
    alias: { 'react-native': 'react-native-web' },
    resolveExtensions: ['.web.tsx', '.web.ts', '.web.js', '.tsx', '.ts', '.js', '.json'],
    plugins: [
      {
        name: 'test',
        setup(b) {
          b.onResolve({ filter: /.*/ }, ({ path: p }) =>
            Object.hasOwn(adapters, p) ? { path: p, namespace: 'adapter' } : undefined,
          );
          b.onLoad({ filter: /.*/, namespace: 'adapter' }, (args) => ({
            contents: adapters[args.path],
            resolveDir: process.cwd(),
          }));
        },
      },
    ],
  });
  const browser = await chromium.launch({ channel: 'chrome' });
  try {
    for (const [width, height] of [
      [320, 568],
      [390, 844],
    ]) {
      const page = await browser.newPage({ viewport: { width, height }, colorScheme: 'dark' });
      const errors = [];
      page.on('pageerror', (err) => {
        errors.push(err.name);
        console.error(err.message.slice(0, 160));
      });
      page.setDefaultTimeout(2600);
      await page.route('**/*', (route) => route.abort());
      await page.setContent(
        '<style>body{margin:0}#app{display:flex;height:100vh;flex-direction:column}::-webkit-scrollbar{display:none}</style><div id="app"></div>',
      );
      await page.addScriptTag({ content: js.outputFiles[0].text });
      const wait = () => page.waitForTimeout(120);
      const shot = async (name) => {
        await wait();
        if (dir) await page.screenshot({ path: path.join(dir, width + '-' + name + '.png') });
      };
      const tap = (name) => page.getByRole('button', { name, exact: true }).click();
      const text = (name) => page.getByText(name, { exact: true }).filter({ visible: true }).first();
      const tab = (name) => text(name).click();
      const visible = (name) => text(name).waitFor();
      const original = await page.evaluate(() => window.account);
      for (const [state, message] of [
        ['restricted', 'Account restricted · Read only'],
        ['unregistered', 'No Phoenix account yet'],
        ['activation_required', 'Activate your Phoenix account'],
        ['ready', 'Your account is ready'],
      ]) {
        await page.evaluate(
          ({ state, original }) => {
            window.account = { ...original, status: state };
            if (state === 'ready') {
              window.replies = [
                { rows: [], coverage: { status: 'empty', reasons: [], flight: { reasons: [] } } },
              ];
              window.account.equityUsd = 0;
              window.account.accounts = [
                {
                  ...original.accounts[0],
                  subaccountIndex: 0,
                  depositedUsdc: 0,
                  availableMarginUsd: 0,
                  positions: [],
                  orders: [],
                  triggers: [],
                },
              ];
            } else {
              delete window.account.accounts;
              delete window.account.equityUsd;
            }
            window.wallet.sessionKey += 'x';
            window.render();
          },
          { state, original },
        );
        await visible(message);
        if (state === 'restricted')
          assert.ok(await page.getByRole('button', { name: 'Deposit', exact: true }).isDisabled());
        else {
          assert.equal(await text('Deposit').count(), 0);
          assert.equal(await text('Positions').count(), 0);
          if (state === 'ready') await visible('Deposit to trade');
          else {
            const plan = await registrationFixture(original.authority, state === 'unregistered');
            await page.evaluate((plan) => {
              const originalRequest = window.intercept;
              window.restore = () => {
                window.intercept = originalRequest;
                delete window.wallet.signTransaction;
                delete window.wallet.connection;
              };
              window.posts = [];
              window.signed = 0;
              window.wallet.connection = { getBlockHeight: async () => 100 };
              window.wallet.signTransaction = async (tx) => {
                window.account.pending = null;
                window.signed++;
                tx.signatures[0].fill(1);
                return tx;
              };
              window.intercept = async (url, options) => {
                if (options.method !== 'POST') return originalRequest(url, options);
                window.posts.push({
                  path: new URL(url).pathname,
                  headers: options.headers,
                  body: JSON.parse(options.body),
                });
                return {
                  ok: true,
                  json: async () => (url.endsWith('/registration') ? plan : { status: 'reconcile' }),
                };
              };
              window.render();
            }, plan);
            await tap(state === 'unregistered' ? 'Open Phoenix account' : 'Activate Phoenix account');
            const hold = page.getByRole('button', { name: 'Hold to sign and submit', exact: true });
            await hold.waitFor();
            await visible('0.00001 SOL');
            if (state === 'unregistered') await visible('0.00002 SOL');
            assert.doesNotMatch(
              await page.locator('body').innerText(),
              /Referral code|fixture|lamports|Review registration|Fee payer|Solana · Connected|USDC deposit/,
            );
            await hold.click({ delay: 100 });
            await page.waitForTimeout(1350);
            assert.equal(await page.evaluate(() => window.signed), 0);
            await page.evaluate((expiry) => {
              window.account.pending = { kind: 'referral', expiry };
            }, plan.expiry);
            await tap('Close phoenix');
            await visible(message);
            await tap(state === 'unregistered' ? 'Open Phoenix account' : 'Activate Phoenix account');
            await hold.waitFor();
            assert.equal(await page.evaluate(() => window.posts.length), 1);
            await hold.click({ delay: 1500 });
            await page.waitForFunction(() => window.posts.length === 2);
            const [prepare, submit] = await page.evaluate(() => window.posts);
            assert.deepEqual(prepare, {
              path: '/perps/phoenix/v2/registration',
              headers: { 'Content-Type': 'application/json' },
              body: { authority: original.authority, requireReferral: true },
            });
            assert.equal(submit.path, '/perps/phoenix/v2/submit');
            assert.deepEqual(submit.headers, prepare.headers);
            assert.deepEqual(Object.keys(submit.body).sort(), ['authority', 'transaction']);
            assert.equal(submit.body.authority, original.authority);
            const expected = Buffer.from(plan.unsignedTransaction, 'base64');
            expected.fill(1, 1, 65); // change only the first signature, leaving the onboarder slot empty
            assert.equal(submit.body.transaction, expected.toString('base64'));
            assert.equal(await page.evaluate(() => window.signed), 1);
            await page.evaluate(() => window.restore());
            await visible(message);
          }
        }
      }
      async function flatProfile(mode) {
        await page.evaluate(
          ({ original, mode }) => {
            const cross = original.accounts.find((c) => c.subaccountIndex === 0);
            const balance = mode === 'withdrawn' ? 0 : 10.758881;
            window.account = {
              ...original,
              equityUsd: balance,
              accounts: [
                {
                  ...cross,
                  positions: [],
                  triggers: [],
                  orders: mode === 'limit' ? cross.orders : [],
                  depositedUsdc: balance,
                  availableMarginUsd: balance,
                },
              ],
            };
            const coverage = { status: 'complete', reasons: [], flight: { reasons: [] } };
            const deposit = {
              type: 'deposit',
              asset: 'USDC',
              amount: '10.758881',
              impactUsd: '10.758881',
              id: 'cash',
              timestamp: Date.now(),
              subaccountIndex: 0,
              excessNative: '0',
            };
            window.requests = [];
            window.replies = [{ rows: [deposit], coverage }];
            if (mode === 'closed' || mode === 'withdrawn') {
              window.replies[0].nextCursor = 'older';
              window.replies.push({ coverage, rows: [{ ...window.events[0], action: 'close' }] });
            }
            if (mode === 'failed') window.replies = [{ status: 503 }];
            if (mode === 'truncated')
              window.replies = [
                { rows: [deposit], coverage: { ...coverage, status: 'partial', reasons: ['page_limit'] } },
              ];
            if (mode === 'partial')
              window.replies = [
                { rows: [deposit], coverage: { ...coverage, status: 'partial', reasons: ['unknown_gap'] } },
              ];
            window.wallet.sessionKey += 'x';
            window.render();
          },
          { original, mode },
        );
      }
      await flatProfile('funded');
      await visible('Available to trade');
      await visible('$10.76');
      await visible('Explore markets');
      assert.equal(await text('1D').count(), 0);
      assert.equal(await text('0').count(), 0);
      assert.equal(await page.evaluate(() => window.requests.some((r) => r.includes('/performance'))), false);
      await tap('Deposit received');
      await visible('+10.758881 USDC');
      await tap('Hide balances');
      assert.doesNotMatch(await page.locator('body').innerText(), /10.75|10.76|Deposit received/);
      await tap('Show balances');
      await tab('Open orders');
      await visible('No open orders');
      await tap('Explore markets');
      assert.equal(await page.evaluate(() => window.destination), '/markets/phoenix');
      await flatProfile('limit');
      await visible('Available to trade');
      await tab('Open orders');
      await visible('Remaining 1.25');
      for (const mode of ['closed', 'withdrawn', 'failed', 'partial', 'truncated']) {
        await flatProfile(mode);
        await visible('1D');
        assert.equal(await text('Explore markets').count(), 0);
        if (mode === 'closed' || mode === 'withdrawn')
          assert.ok(await page.evaluate(() => window.requests.includes('/history?limit=30&cursor=older')));
      }
      console.log(width, 'funded profile and history passed');
      await page.evaluate((original) => {
        window.account = original;
        window.wallet.sessionKey += 'x';
        window.render();
      }, original);
      await visible('Account equity');
      assert.deepEqual(errors, []);
      console.log(width, 'profile onboarding passed');
      if (process.env.PHOENIX_ONBOARDING_ONLY) {
        await page.close();
        continue;
      }
      await shot('overview');
      for (const p of ['1D', '1W', '1M', '3M', 'All'])
        assert.ok((await page.getByRole('tab', { name: p, exact: true }).boundingBox()).height >= 44);
      await visible('+$15.00');
      await page.getByLabel('X position details').click();
      await visible('Close position');
      await shot('long');
      await tap('Hide balances');
      assert.equal(await page.getByText('Close position').count(), 0);
      assert.equal(await page.getByLabel('Trading P&L in USD').count(), 0);
      await tap('Show balances');
      await visible('+$15.00'); // 3 long at $95 with the fixture mark at $100.

      await page.getByLabel('Y position details').click();
      await visible('Close position');
      await shot('short');
      await tab('Open orders');
      await visible('Remaining 1.25');
      await shot('orders');
      await tab('History');
      await visible('X/Y · Shared Flight fee');
      await shot('history');
      await tap('Hide balances');
      await shot('private');
      assert.doesNotMatch(await page.locator('body').innerText(), /\$|X-PERP|Flight|25%/);
      await tap('Show balances');
      await page.getByRole('button', { name: 'Deposit' }).evaluate((el) => {
        const other = document.querySelector('[aria-label="Withdraw"]');
        el.click();
        el.click();
        other.click();
      });

      await tap('Dismiss Move');
      await tap('Withdraw');
      await page.evaluate(() => (window.fail = true));
      await tap('Dismiss Move');
      assert.deepEqual(await page.evaluate(() => window.moves), [{ to: 'phoenix' }, { from: 'phoenix' }]);
      await page.getByText(/Stale account/).waitFor();
      assert.ok(await page.getByRole('button', { name: 'Deposit' }).isDisabled());
      await page.evaluate(() => (window.fail = false));
      await page.getByText(/Stale account/).click();
      await visible('$1,000.00');
      // Elapsed plot, guide and signed readout at the middle observation.
      const plot = page.getByLabel('Trading P&L in USD');
      const svg = plot.locator('svg');
      await wait();
      await plot.scrollIntoViewIfNeeded();
      const bounds = await svg.boundingBox();
      const x = bounds.x + (bounds.width * 39.2) / 360,
        y = bounds.y + bounds.height / 2;
      await page.mouse.move(x + 14, y);
      await page.mouse.down();
      await page.mouse.move(x, y, { steps: 3 });
      await visible('−$2.25');
      assert.ok((await page.locator('body').innerText()).includes('00:01 UTC'));
      assert.equal(Number(await svg.locator('line').getAttribute('x1')), 39.2);
      assert.equal((await svg.boundingBox()).y, bounds.y);
      await shot('scrub');
      await page.mouse.up();
      await visible('+$4.60');
      await page.evaluate(() => {
        window.hold = '1W';
      });
      await tab('1W');
      await page.waitForFunction(() => !!window.release);
      await tab('3M');
      await page.evaluate(() => window.release());
      await visible('−$4.60');
      await shot('loss');
      await page.evaluate(() => (window.gap = true));
      await tab('All');
      await visible('+$4.60');
      assert.equal(await svg.locator('circle').count(), 4);
      await tab('1M');
      await visible('+$4.60');
      await tab('1D');
      await visible('+$4.60');
      assert.ok(
        await page.evaluate(() =>
          ['1W', '1M', '3M', 'All', '1D'].every((p) => window.requests.includes('/performance?period=' + p)),
        ),
      );
      // History follows empty pages, preserves server order and retries the exact cursor.
      const history = async (code) => {
        await tab('Positions');
        await page.evaluate(code);
        await tab('History');
      };
      await history(() => {
        window.requests = [];
        window.replies = [
          { rows: window.events.slice(0, 2), nextCursor: 'c+1' },
          { rows: [], nextCursor: 'c&2' },
          { rows: window.events.slice(1) },
        ];
      });
      await tap('Load more');
      await visible('End of available history');
      assert.deepEqual(await page.evaluate(() => window.requests), [
        '/history?limit=30',
        '/history?limit=30&cursor=c%2B1',
        '/history?limit=30&cursor=c%262',
      ]);
      assert.equal(await page.getByText('X/Y · Shared Flight fee', { exact: true }).count(), 1);
      await history(() => {
        window.requests = [];
        window.replies = [
          { rows: [], nextCursor: 'a' },
          { rows: [], nextCursor: 'b' },
          { rows: [], nextCursor: 'a' },
        ];
      });
      await visible('Pagination stopped · Restart history');
      const retry = 'History unavailable · Retry';
      await history(() => {
        window.requests = [];
        window.replies = [
          { rows: [], nextCursor: 'a' },
          { status: 400, code: 'INVALID_INPUT' },
          { rows: [], nextCursor: 'b' },
          { status: 400, code: 'INVALID_INPUT' },
        ];
      });
      await visible(retry);
      assert.equal(await page.evaluate(() => window.requests.length), 4);
      await history(() => {
        window.requests = [];
        window.replies = [
          { rows: window.events.slice(0, 1), nextCursor: 'a' },
          { status: 503 },
          { rows: window.events.slice(1) },
        ];
      });
      await tap('Load more');
      await visible(retry);
      await visible('Realized −$4.00');
      await tap(retry);
      await visible('End of available history');
      assert.ok(
        await page.evaluate(() => window.requests.length === 3 && window.requests[1] === window.requests[2]),
      );
      await history(() => {
        window.replies = [{ rows: [], coverage: { status: 'empty', reasons: [], flight: { reasons: [] } } }];
      });
      await visible('No activity');
      await history(() => {
        const [fill, flight, cash] = window.events;
        const rows = [
          ...['open', 'increase', 'reduce', 'close', 'flip'].map((action, i) => ({
            ...fill,
            action,
            from: action === 'open' ? null : 'short',
            to: action === 'close' ? null : action === 'flip' ? 'long' : 'short',
            id: String(i),
            impactUsd: '0',
          })),
          ...['-0.50', '0.20', '0.10', '-0.30'].map((impactUsd, i) => ({
            ...fill,
            type: i < 2 ? 'trading_fee' : 'funding',
            impactUsd,
            id: 'fee' + i,
          })),
          flight,
          { ...flight, id: 'duplicate' },
          { ...flight, id: 'single', groupId: 'single', symbols: ['X'], scope: 'market' },
          { ...cash, id: 'wd', type: 'withdrawal', asset: 'USDC', amount: '-2', impactUsd: '-2' },
          { ...cash, amount: null, excessNative: '200' },
        ];
        window.replies = [
          { rows, coverage: { status: 'partial', reasons: ['unpriced_cash_flow'], flight: { reasons: [] } } },
        ];
      });
      for (const label of [
        'open short',
        'increase short',
        'reduce short',
        'close short',
        'Flip short → long',
        'Trading fee',
        'Trading rebate',
        'Funding',
        'Flight fee',
      ])
        await visible('X · ' + label);
      for (const label of [
        'Realized $0.00',
        '−$0.50',
        '+$0.20',
        '+$0.10',
        '−$0.30',
        '-2 USDC',
        'Amount unavailable · Excess 200 native units',
        'Partial history · unpriced cash flow',
      ])
        await visible(label);
      assert.equal(await page.getByText('X/Y · Shared Flight fee', { exact: true }).count(), 1);
      // Direct fallback, retained discovery state and same-market return.
      await tap('Back');
      await tap('Movers');
      const search = page.getByLabel('Search markets or names');
      await search.fill('X');
      await page
        .getByLabel(/^Sort by/)
        .first()
        .click();
      await tap('Open Phoenix profile');
      await visible('+$15.00');
      await tap('Back');
      assert.equal(await search.inputValue(), 'X');
      await page.evaluate(() => window.mount('detail'));
      const context = page.getByPlaceholder('Chart and Feed context');
      await context.fill('changed');
      await tap('Open Phoenix profile');
      await visible('+$15.00');
      assert.equal(
        await page.evaluate(
          () => window.params.source === 'X-PERP' && window.params.marketId === 'phoenix:X',
        ),
        true,
      );
      const instrumentOrder = () =>
        page
          .getByText(/^[XY]-PERP$/)
          .filter({ visible: true })
          .allTextContents();
      assert.deepEqual(await instrumentOrder(), ['X-PERP', 'Y-PERP']);
      await tab('Open orders');
      assert.deepEqual(await instrumentOrder(), ['X-PERP', 'X-PERP', 'X-PERP', 'Y-PERP', 'Y-PERP']);
      await tab('Positions');
      await page.getByLabel('X position details').click();
      await page.getByLabel('View X market').click();
      assert.equal(await context.inputValue(), 'changed');
      await tap('Open Phoenix profile');
      await visible('+$15.00');
      await page.getByLabel('Y position details').click();
      await page.getByLabel('View Y market').click();
      assert.equal(
        await page.evaluate(
          () => window.params.symbol === 'Y-PERP' && window.params.marketId === 'phoenix:Y',
        ),
        true,
      );
      await page.evaluate(() => window.mount('profile', { source: 'X-PERP', marketId: 'phoenix:old' }));
      await visible('+$10.00');
      await page.getByLabel('X position details').click();
      assert.ok(await page.getByLabel('View X market').isDisabled());
      // Preparation and disconnected sessions do not fetch private reads.
      await page.evaluate(() => {
        window.requests = [];
        window.wallet.connected = false;
        window.render();
      });
      await visible('Connect Solana wallet');
      await page.evaluate(() => {
        window.wallet.isPreparing = true;
        window.render();
      });
      await visible('Restoring your wallet…');
      assert.equal(await page.evaluate(() => window.requests.length), 0);
      await page.evaluate(() => {
        window.wallet.connected = true;
        window.wallet.signAndSendTransaction = null;
        window.wallet.isPreparing = false;
        window.delay = true;
        window.render();
      });
      await page.waitForFunction(() => !!window.releaseAccount);
      await page.evaluate(() => {
        window.delay = false;
        window.switchWallet();
      });
      await visible('$777.00');
      await page.evaluate(() => window.releaseAccount());
      await wait();
      assert.equal(await text('$1,000.00').count(), 0);
      const reload = async (patch) => {
        await page.evaluate(patch);
        await page.evaluate(() => {
          window.wallet.sessionKey += 'x';
          window.render();
        });
        await wait();
      };
      const disabled = (name) => page.getByRole('button', { name, exact: true }).isDisabled();
      // Same-session refresh recovers the loaded tail and row offset after a new event.
      await page.evaluate(() => {
        window.params = {};
        window.rows = Array.from({ length: 60 }, (_, i) => ({
          ...window.events[0],
          id: 'row' + i,
          symbol: 'EVENT' + i,
          timestamp: 1800000000000 - i * 60000,
        }));
        window.replies = [
          { rows: window.rows.slice(0, 30), nextCursor: 'more' },
          { rows: window.rows.slice(30) },
        ];
      });
      await tab('History');
      await tap('Load more');
      const anchor = text('EVENT46 · Flip long → short');
      await anchor.evaluate((el) => el.scrollIntoView({ block: 'center' }));
      await wait();
      const before = (await anchor.boundingBox()).y;
      await page.evaluate(() => {
        const rows = [{ ...window.rows[0], id: 'new', symbol: 'LATEST' }, ...window.rows];
        window.replies = [
          { rows: rows.slice(0, 30), nextCursor: 'second' },
          { rows: rows.slice(30, 60), nextCursor: 'third' },
          { rows: rows.slice(60) },
        ];
        window.router.push({ pathname: 'detail', params: {} });
      });
      await wait();
      await page.evaluate(() => window.router.back());
      await visible('LATEST · Flip long → short');
      await visible('EVENT59 · Flip long → short');
      await wait();
      assert.ok(Math.abs((await anchor.boundingBox()).y - before) < 3, 'history offset changed');
      await page.getByLabel('Deposit', { exact: true }).evaluate((el) => el.click());
      await visible('Dismiss Move');
      await page.evaluate(() => {
        const rows = [
          ...Array.from({ length: 5 }, (_, i) => ({ ...window.rows[0], id: 'n' + i, symbol: 'NEW' + i })),
          ...window.rows,
        ];
        window.replies = [
          { rows: rows.slice(0, 30), nextCursor: 'p2' },
          { rows: rows.slice(30, 60), nextCursor: 'p3' },
          { rows: rows.slice(60) },
        ];
        window.hold = '1D';
        window.release = null;
        window.requests = [];
      });
      await tap('Dismiss Move');
      await visible('NEW0 · Flip long → short');
      await visible('EVENT59 · Flip long → short');
      await wait();
      const checkAnchor = async () => {
        const delta = (await anchor.boundingBox()).y - before;
        assert.ok(Math.abs(delta) < 3, 'History drift: ' + delta);
      };
      await checkAnchor();
      await page.evaluate(() => {
        window.hold = null;
        window.release();
      });
      await shot('history-restore');
      await checkAnchor();
      await tab('Positions');
      // Reject future marks permanently for this read, then accept fresh evidence.
      await reload(() => {
        window.markets[0].statsAsOfMs = Date.now() + 5000;
      });
      await page.evaluate(() => (window.shift = 6000));
      await page.waitForTimeout(1100);
      assert.equal(await text('+$15.00').count(), 0);
      await reload(() => (window.markets[0].statsAsOfMs = Date.now()));
      await visible('+$15.00');
      await page.getByLabel('X position details').click();
      await visible('Close position');
      await page.evaluate(() => {
        window.delay = true;
        window.shift += 31000;
        window.markets[0].statsAsOfMs = Date.now();
        window.releaseAccount = null;
      });
      await page.waitForFunction(() => !!window.releaseAccount);
      assert.ok((await disabled('Withdraw')) && (await disabled('Deposit')));
      assert.equal(await page.getByLabel('Hypothetical X price').count(), 0);
      await page.evaluate(() => {
        window.delay = false;
        window.releaseAccount();
      });
      await wait();
      assert.ok(!(await disabled('Deposit')));
      await reload(() => (window.chartFail = true));
      await visible('P&L unavailable · Retry');
      await visible('$777.00');
      await page.evaluate(() => (window.chartFail = false));
      await tap('P&L unavailable · Retry');
      await visible('+$4.60');
      for (const [reason, expected] of [
        ['no_closed_observations', 'No closed observations yet'],
        ['no_observations', 'Observations unavailable'],
        ['insufficient_observations', 'No measurable interval'],
      ]) {
        await page.evaluate((reason) => {
          window.chart = {
            points: [],
            summary: null,
            coverage: { status: 'partial', reasons: [reason], flight: { reasons: [] } },
          };
          window.wallet.sessionKey += 'x';
          window.render();
        }, reason);
        await visible(expected);
        assert.equal(await plot.count(), 0);
      }
      for (const [pnlUsd, expected] of [
        ['4.70', '+$4.70'],
        ['0', '$0.00'],
      ]) {
        await page.evaluate((pnlUsd) => {
          window.chart = {
            summary: { pnlUsd, verifiedAdditionalFlightCostUsd: null },
            baseline: 'first_available',
            coverage: {
              status: 'partial',
              reasons: ['shifted_start', 'stale_end', 'window_limit'],
              flight: { reasons: ['unverified_execution'] },
            },
          };
          window.wallet.sessionKey += 'x';
          window.render();
        }, pnlUsd);
        await visible(expected);
        assert.match(
          await page.locator('body').innerText(),
          /shifted start.*stale end.*window limit.*First available baseline/,
        );
      }
      await page.evaluate(() => (window.chart = null));
      await reload(() => (window.account.pending = { kind: 'deposit' }));
      assert.ok((await disabled('Deposit')) && (await disabled('Withdraw')));
      await visible('$777.00');
      await reload(() => {
        window.account.pending = null;
        window.account.head = 109;
      });
      assert.ok(!(await disabled('Deposit')) && (await disabled('Withdraw')));
      await reload(() => {
        window.account.head = 110;
        window.account.slot = 78;
      });
      assert.ok(!(await disabled('Withdraw')));
      await reload(() => (window.account.slot = 77));
      await visible('Retry account check');
      await shot('error');
      await page.evaluate(() => (window.account.slot = 109));
      await tap('Retry account check');
      await visible('$777.00');
      await tap('Deposit');
      await visible('Dismiss Move');
      await page.evaluate(() => {
        window.shift += 40000;
        window.requests = [];
      });
      await page.waitForTimeout(1100);
      assert.equal(await text('Dismiss Move').count(), 0);
      assert.equal(await page.evaluate(() => window.requests.filter((p) => p === '').length), 1);
      await tap('Withdraw');
      await visible('Dismiss Move');
      await page.evaluate(() => {
        window.requests = [];
        window.appState('background');
      });
      await wait();
      assert.equal(await text('Dismiss Move').count(), 0);
      await page.evaluate(() => {
        window.shift += 40000;
        window.appState('active');
      });
      await wait();
      assert.equal(await page.evaluate(() => window.requests.filter((p) => p === '').length), 1);
      await reload(() => {
        window.run = { run: { solanaOwner: 'other' }, phase: 'running' };
      });
      assert.ok((await disabled('Deposit')) && (await disabled('Withdraw')));
      await reload(() => {
        window.run = { run: { solanaOwner: window.wallet.address }, phase: 'running' };
      });
      assert.ok(await disabled('Deposit'));
      await reload(() => {
        window.run = { run: { solanaOwner: 'other' }, phase: 'failed' };
      });
      assert.ok(!(await disabled('Deposit')));
      await reload(() => {
        window.run = { run: { solanaOwner: window.wallet.address }, phase: 'failed' };
      });
      assert.ok(!(await disabled('Deposit')));
      await tap('Withdraw');
      await page.evaluate(() => {
        window.run = { run: { solanaOwner: window.wallet.address }, phase: 'done' };
        window.render();
      });
      await wait();
      await tap('Dismiss Move');
      await wait();
      assert.ok(await page.evaluate(() => !window.run.run));
      await tap('Withdraw');
      await page.evaluate(() => {
        window.run = { run: { solanaOwner: window.wallet.address }, phase: 'done' };
        window.render();
      });
      await wait();
      await page.evaluate(() => {
        window.account.accounts[1].withdrawableUsdc = 0;
        window.run = {};
        window.render();
      });
      await wait();
      assert.equal(await text('Dismiss Move').count(), 0);
      assert.ok(await disabled('Withdraw'));
      await reload(() => {
        window.scale = 2;
        window.chart = {
          points: window.timeline.map((p, i) => (i === 1 ? { ...p, pnlUsd: '-12345678.123456' } : p)),
        };
        window.markets[0].statsAsOfMs = Date.now();
      });
      await plot.evaluate((el) => el.scrollIntoView({ block: 'center' }));
      await wait();
      const box = await svg.boundingBox(),
        cx = box.x + (box.width * 39.2) / 360,
        cy = box.y + box.height / 2;
      await page.mouse.move(cx + 14, cy);
      await page.mouse.down();
      await page.mouse.move(cx, cy, { steps: 3 });
      await shot('negative-2x');
      assert.ok((await page.locator('body').innerText()).includes('−$12,'));
      assert.equal((await svg.boundingBox()).y, box.y);
      await page.mouse.up();
      await page.getByLabel('X position details').click();
      await page.waitForTimeout(670);
      await shot('reveal-2x');
      const lastTab = await text('History').boundingBox();
      assert.ok((await text('Entry').boundingBox()).y >= lastTab.y + lastTab.height);
      await reload(() => {
        window.scale = 1;
        window.chart = null;
        window.run = {};
        window.insets = { top: 23, bottom: 18 };
        window.account.equityUsd = 987654321098.12;
      });
      await page.emulateMedia({ colorScheme: 'light' });
      await shot('light');
      assert.equal(
        await page
          .getByLabel('$987,654,321,098.12')
          .evaluate((el) => getComputedStyle(el.firstElementChild).color),
        'rgb(245, 250, 252)', // Phoenix keeps the dark trading palette in light system mode.
      );

      await reload(() => {
        const symbol = 'ASUPERLONGSYMBOL12345678';
        window.markets.push({
          ...window.markets[0],
          symbol: symbol + '-PERP',
          venueSymbol: symbol,
          marketId: 'phoenix:long',
          metadata: { marketPubkey: 'long' },
          statsAsOfMs: Date.now(),
        });
        const x = window.account.accounts[1];
        x.positions[0].symbol = symbol;
        window.account.accounts = [
          x,
          ...Array.from({ length: 10 }, (_, i) => ({
            ...window.account.accounts[0],
            subaccountIndex: i + 1,
          })),
        ];
      });
      for (const scale of [1.6, 2]) {
        const sheet = await page.addStyleTag({
          content:
            'div[dir="auto"] {font-size:' +
            12 * scale +
            'px !important} [aria-label="$987,654,321,098.12"] div {font-size:' +
            26 * scale +
            'px !important}',
        });
        await wait();
        await shot('equity-' + scale);
        const titles = page.getByRole('tab').filter({ hasText: /Positions|Open orders|History/ });
        await titles.first().scrollIntoViewIfNeeded();
        const boxes = await titles.evaluateAll((nodes) =>
          nodes.map((el) => el.getBoundingClientRect().toJSON()),
        );
        assert.equal(boxes.length, 3);
        for (const [i, box] of boxes.entries()) {
          assert.ok(box.left >= 0 && box.right <= width);
          for (const other of boxes.slice(i + 1))
            assert.ok(other.left >= box.right || other.top >= box.bottom);
        }
        const link = page.getByLabel(/^View ASUPE/).first();
        await link.scrollIntoViewIfNeeded();
        assert.ok(await link.evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
        await shot('long-' + scale);
        await sheet.evaluate((el) => el.remove());
        await page.getByLabel('Hide balances').scrollIntoViewIfNeeded();
      }
      await page.addStyleTag({ content: 'div[dir="auto"] {font-size: 22px !important}' });
      await shot('large');
      await reload(() => {
        window.account.equityUsd = 0;
        window.account.accounts = [
          { ...window.account.accounts[0], positions: [], orders: [], triggers: [], withdrawableUsdc: 0 },
        ];
        window.chart = {
          summary: null,
          points: [],
          effective: { start: null, end: null },
          coverage: { status: 'empty', reasons: [], flight: { reasons: [] } },
        };
      });
      await visible('No open positions');
      await visible('No trading activity');
      await shot('empty');
      assert.ok(!(await disabled('Deposit')) && (await disabled('Withdraw')));
      assert.deepEqual(errors, []);
      console.log(width, 'route passed');
      await page.close();
    }
  } finally {
    await browser.close();
  }
}
run().catch((e) => {
  console.error(e.message.slice(0, 800));
  process.exitCode = 1;
});
