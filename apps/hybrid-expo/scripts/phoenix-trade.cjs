// Run from apps/hybrid-expo. Only intercepted fixture HTTP and inert wallet methods.
const { chromium } = require('@playwright/test');
const { build } = require(require.resolve('esbuild', { paths: [require.resolve('tsx')] }));
const fs = require('node:fs'),
  path = require('node:path');
const assert = require('node:assert/strict');
const dir = path.resolve('../../docs/modules/phoenix/verification/issue-1508/rendered');
fs.mkdirSync(dir, { recursive: true });
const adapters = {
  './profile/Move': 'export const useBusy=()=>false,Move=()=>null',
  'expo-router': 'export const useRouter=()=>({})',
  '@react-navigation/native': 'export const useIsFocused=()=>true',
  'react-native-safe-area-context': 'export const useSafeAreaInsets=()=>window.insets||({top:0,bottom:0})',
  'expo-image': 'export const Image=()=>null',
  '@expo/vector-icons/MaterialIcons': 'export default ()=>"←"',
  '@/components/AppProfileButton': 'export const AppProfileButton=()=>null',
  '@/features/wallet/components/ConnectionSheet': 'export const ConnectionSheet=()=>null',
  '../haptics': 'export const useInteractionHaptics=()=>({reset(){},threshold(){}})',
  './discovery/useDiscovery': 'export const requestCatalog=async()=>window.catalog',
  '@/features/perps/use-phoenix-live-market':
    'export const usePhoenixLiveMarket=()=>({connectionSequence:0})',
  '@/hooks/useWallet': 'export const useWallet=()=>window.wallet',
  '@/lib/api':
    'export const resolveApiBaseUrl=()=>"https://fixture.invalid",fetchWithTimeout=(...args)=>window.intercept(...args)',
  '@react-native-async-storage/async-storage':
    'const db=new Map();export default {getItem:k=>db.get(k),setItem:(k,v)=>db.set(k,v)}',
  'react-native-reanimated': `
 import {View,Text} from 'react-native';import {useRef} from 'react';
 const chain=new Proxy(()=>chain,{get:()=>chain});
 export const ReduceMotion=chain,Easing=chain,FadeIn=chain,FadeOut=chain,FadeInUp=chain,useEvent=()=>null,useSharedValue=v=>useRef({value:v}).current,runOnJS=f=>f,useAnimatedStyle=f=>f(),useReducedMotion=()=>true,withTiming=v=>v,withRepeat=v=>v;
 export default {View,Text,createAnimatedComponent:c=>c}
 `,
};
const input = `
 import {createRoot} from 'react-dom/client'
 import {Dimensions,AccessibilityInfo} from 'react-native'
 import {GestureHandlerRootView} from 'react-native-gesture-handler'
 import {PhoenixMarketDetailScreen} from './features/perps/PhoenixMarketDetailScreen'
 import {authority,market,response,snapshot} from './features/perps/trade/fixture'
 import bs58 from 'bs58'
 import {Buffer} from 'buffer'
 window.Buffer=Buffer
 window.dimensions=()=>Dimensions.get('window')
 AccessibilityInfo.setAccessibilityFocus=()=>{}
 window.catalog={catalogAsOfMs:Date.now(),markets:[{...market,marketId:'phoenix:'+market.metadata.marketPubkey}]}
 const state=snapshot(),trace=window.trace=[];window.fixture={state,market}
 let sent=false
 window.wallet={sessionKey:'fixture',source:'mwa',address:authority,connected:true,
 connection:{getSlot:async()=>810,getBlockHeight:async()=>900,sendRawTransaction:async()=>{
 trace.push('send');sent=true;return bs58.encode(new Uint8Array(64).fill(5))}},
 signTransaction:async tx=>{trace.push('sign');tx.signatures[0].fill(5);return tx},signAndSendTransaction:()=>{throw Error('legacy call')}}
 const price=i=>50000+(i-60)*15+Math.sin(i*0.6)*160
 const candles=Array.from({length:61},(_,i)=>({time:1700000000+i*3600,open:price(i-1),close:price(i),high:Math.max(price(i),price(i-1))+50,low:Math.min(price(i),price(i-1))-55,volume:1+(i*7)%11}))
 window.intercept=async(url,options)=>{
 const intent=options?.body&&JSON.parse(options.body)
 const endpoint=url.split('?')[0].split('/').pop()
 let data
 if(url.includes('/candles'))data=candles
 else if(url.includes('/markets/'))data=market
 else if(url.includes('/accounts/')){
 trace.push(url.includes('signature=')?'reconcile':'account')
 if(sent){state.pending=null;state.confirmation='finalized'}
 data=state
 }else if(endpoint==='preview'||endpoint==='order'){
 trace.push([endpoint,{...intent,authority:'A'}])
 data=response(intent)
 if(endpoint==='order'){
 state.pending={kind:'order',expiry:1000}
 data.preview.exchangeFeeUsd=0.25
 data.preview.totalFeeUsd=0.25+data.preview.builderFeeUsd
 }else{delete data.unsignedTransaction;delete data.requiredSigners;delete data.expiry}
 }else data=[]
 return new Response(JSON.stringify(data))
 }
 createRoot(document.querySelector('#app')).render(<GestureHandlerRootView style={{flex:1}}><PhoenixMarketDetailScreen symbol="BTC-PERP"/></GestureHandlerRootView>)
`;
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
      [390, 844],
      [320, 568],
    ]) {
      const page = await browser.newPage({ viewport: { width, height } });
      page.setDefaultTimeout(3500);
      const errors = [];
      page.on('pageerror', (err) => {
        errors.push(err.message);
        console.error(err.stack.slice(0, 900));
      });
      await page.route('**/*', (route) => route.abort());
      await page.setContent(
        '<style>body{margin:0}#app{display:flex;height:100vh;flex-direction:column;background:#073b4c}</style><div id="app"></div>',
      );
      await page.addScriptTag({ content: js.outputFiles[0].text });
      const wait = (ms) => page.waitForTimeout(ms);
      const tap = (label) => page.getByRole('button', { name: label, exact: true }).click();
      const text = (t) => page.getByText(t, { exact: true }).first().click();
      const shot = async (n) => {
        await wait(120);
        await page.screenshot({ path: path.join(dir, width + '-' + n + '.png') });
      };
      try {
        await tap('Trade');
        await wait(350);
        const openSize = () => page.getByRole('button', { name: /^Size USDC/ }).click();
        await page.getByRole('button', { name: 'Size USDC 900', exact: true }).waitFor();
        await page.getByText('Margin $900.00', { exact: true }).waitFor();
        assert.doesNotMatch(
          await page.locator('body').innerText(),
          /Shared margin|Margin · USDC|BTC \/ USDC/,
        );
        await shot('empty');
        assert.equal(await page.getByRole('switch', { name: 'Feed' }).count(), 0);
        await tap('Market');
        await page.getByText('Mark price', { exact: true }).waitFor();
        assert.match(
          await page.getByText('Mark price', { exact: true }).locator('..').innerText(),
          /\$50,000/,
        );
        assert.doesNotMatch(
          await page.locator('body').innerText(),
          /Inspect ↗|Price · USD|Depth unavailable/,
        );
        await tap('Limit');
        await tap('Cross');
        await tap('Switch size to BTC');
        await page.getByRole('button', { name: /^Size BTC/ }).click();
        await tap('Decimal point');
        await tap('0');
        await tap('1');
        await tap('Dismiss keypad');
        await page.getByText('Margin $1,250.00', { exact: true }).waitFor();
        await tap('Switch size to USDC');
        await tap('Size USDC 499.999');
        for (let i = 0; i < 7; i++) await tap('Delete previous digit');
        for (const c of '500') await tap(c);
        await tap('Dismiss keypad');
        assert.doesNotMatch(
          await page.locator('body').innerText(),
          /Review ·|Refresh account and quote|without holding/,
        );
        await shot('cross');
        const changeLeverage = async (multiple, expected) => {
          const slider = page.getByLabel('Leverage', { exact: true });
          await slider.scrollIntoViewIfNeeded();
          const box = await slider.boundingBox();
          await slider.click({ position: { x: 76 + ((box.width - 96) * (multiple - 1)) / 9, y: 16 } });
          await page.getByRole('button', { name: 'Size USDC ' + expected, exact: true }).waitFor();
        };
        await changeLeverage(5, 6250);
        await changeLeverage(1, 1250);
        await tap('Isolated');
        await changeLeverage(5, 4500);
        await changeLeverage(1, 900);
        await openSize();
        await tap('Decimal point');
        await tap('Decimal point');
        await page.getByRole('button', { name: 'Size USDC 0.', exact: true }).waitFor();
        await tap('Delete previous digit');
        await tap('Delete previous digit');
        for (const c of '100') await tap(c);
        await shot('keypad');
        await tap('Dismiss keypad');
        await wait(470);
        await shot('long');

        await page.getByRole('button', { name: 'Hold to Long', exact: true }).scrollIntoViewIfNeeded();
        await shot('long-bottom');
        await tap('Short');
        await wait(480);
        await shot('short');
        await tap('Long');
        await text('Edit ↗');
        await page.getByRole('button', { name: 'Increase one tick' }).scrollIntoViewIfNeeded();
        await page
          .getByText('Price · USD', { exact: true })
          .evaluate((node) => node.scrollIntoView({ block: 'center' }));
        await shot('limit');
        await tap('Increase one tick');
        await page.getByRole('button', { name: 'Exact limit USD 50000', exact: true }).waitFor();
        await tap('Decrease one tick');
        assert.doesNotMatch(await page.locator('body').innerText(), /Depth unavailable|Limit · indicative/);
        await tap('Market');
        await page.getByText('Mark price', { exact: true }).waitFor();
        await shot('market');
        await text('Add +');
        await tap('Take profit %');
        await tap('4');
        await tap('Stop loss %');
        await tap('4');
        await tap('Dismiss keypad');
        await wait(550);
        await page
          .getByRole('button', { name: 'Take profit 4 %', exact: true })
          .evaluate((node) => node.scrollIntoView({ block: 'center' }));
        await shot('exits');
        await text('Done');
        await shot('summary');
        const hold = page.getByRole('button', { name: 'Hold to Long', exact: true });
        await hold.click({ delay: 120 });
        await wait(1350);
        assert.equal(
          await page.evaluate(() => trace.filter((e) => e[0] === 'order' || e[0] === 'preview').length),
          0,
        );
        await hold.click({ delay: 1450 });
        await page.getByText(/Final terms changed/).waitFor();
        await shot('review');
        const fee = await page.getByText(/Entry estimate · was/).boundingBox();
        assert.ok(fee.y >= 52 && fee.y + fee.height < height);
        const change = await page.getByText(/Final terms changed/).boundingBox();
        assert.ok(change.y >= 52 && change.y < height - 150);
        await page
          .getByText(/Final terms changed/)
          .evaluate((node) => node.scrollIntoView({ block: 'center' }));
        await shot('review-top');
        assert.equal(await page.evaluate(() => trace.includes('sign')), false);
        await page
          .getByRole('button', { name: 'Hold to accept revised Long', exact: true })
          .click({ delay: 1450 });
        await wait(320);
        await page.getByText('Order placed', { exact: true }).waitFor();
        assert.doesNotMatch(await page.locator('body').innerText(), /Open Phoenix in Wallet|Fill unverified/);
        await shot('result');
        const trace = await page.evaluate(() => window.trace);
        assert.equal(trace.filter((e) => e[0] === 'order').length, 1);
        assert.deepEqual(
          trace.filter((v) => ['sign', 'send', 'reconcile'].includes(v)),
          ['sign', 'send', 'reconcile'],
        );
        await text('Order placed');
        await page.getByRole('button', { name: 'Trade', exact: true }).waitFor();
        await page.getByRole('switch', { name: 'Feed' }).waitFor();
        await page.getByRole('radio', { name: 'Line chart' }).click();
        await tap('Candle interval, 1h');
        await text('4h');
        await wait(200);
        await tap('Trade');
        await page.getByRole('button', { name: 'Candle interval, 4h' }).waitFor();
        await page.getByRole('radio', { name: 'Candlestick chart' }).click();
        const drag = async (label, distance) => {
          const tag = page.locator('[aria-label^="' + label + ' $"]').first();
          await tag.scrollIntoViewIfNeeded();
          const old = await tag.getAttribute('aria-label');
          const box = await tag.boundingBox();
          await page.mouse.move(box.x + 10, box.y + 8);
          await page.mouse.down();
          await page.mouse.move(box.x + 10, box.y + 8 + distance, { steps: 8 });
          await page.mouse.up();
          await wait(90);
          const next = await tag.getAttribute('aria-label');
          console.log(width, old, next);
          assert.notEqual(old, next);
          await page.evaluate((line) => window.trace.push(line), [old, next]);
        };
        await drag('Limit', 15);
        await text('Add +');
        await tap('Take profit %');
        await tap('2');
        await tap('Stop loss %');
        await tap('2');
        await tap('Dismiss keypad');
        await drag('TP', 9);
        await drag('SL', -9);
        await shot('drag');
        await page
          .getByRole('button', { name: /Take profit [0-9.]+ \$/ })
          .first()
          .evaluate((node) => node.scrollIntoView({ block: 'center' }));
        await shot('drag-fields');
        await tap('Close trade');
        await page.getByRole('radio', { name: 'Line chart', checked: true }).waitFor();
        await page.getByRole('button', { name: 'Candle interval, 4h' }).waitFor();
        assert.ok(await page.evaluate(() => window.trace.filter((e) => e === 'reconcile').length >= 2));
        fs.writeFileSync(
          path.join(dir, width + '.json'),
          JSON.stringify(await page.evaluate(() => window.trace), null, 2),
        );
        await page.evaluate(() => {
          Object.assign(window.fixture.state.accounts[0], {
            withdrawableUsdc: 150000,
            availableMarginUsd: 150000,
          });
          window.insets = { top: 24, bottom: 30 };
          window.dimensions().fontScale = 1.6;
        });
        await page.addStyleTag({ content: 'div[dir="auto"]{font-size:21px!important}' });
        await tap('Trade');
        await openSize();
        for (const digit of '12345.123456') await tap(digit === '.' ? 'Decimal point' : digit);
        await wait(220);
        await shot('large');
        await tap('Dismiss keypad');
        await wait(480);
        await shot('large-review');
        const amount = await page.getByText('12345.123456', { exact: true }).first().boundingBox();
        const size = await page
          .getByRole('button', { name: 'Size USDC 12345.123456', exact: true })
          .boundingBox();
        assert.ok(amount.y >= size.y && size.x >= 0 && size.x + size.width <= width);
        await page.getByRole('button', { name: 'Hold to Long', exact: true, disabled: false }).waitFor();
        await text('Add +');
        await tap('Take profit %');
        await tap('4');
        await tap('Stop loss %');
        await tap('4');
        await tap('Dismiss keypad');
        const checkLevels = async (short) => {
          await wait(450);
          await page
            .getByRole('button', { name: 'Candle interval, 4h' })
            .evaluate((el) => el.scrollIntoView({ block: 'start' }));
          await shot(short ? 'large-short-levels' : 'large-levels');
          let bottom = 0;
          for (const name of short ? ['SL', 'Limit', 'TP'] : ['TP', 'Limit', 'SL']) {
            const tag = page.locator('[aria-label^="' + name + ' $"]').first();
            const box = await tag.boundingBox();
            const plot = await tag.evaluate((el) => el.offsetParent.getBoundingClientRect().toJSON());
            assert.ok(
              box.y >= bottom && box.y + box.height <= plot.y + plot.height * 0.82 - 29,
              JSON.stringify({ name, box, plot }),
            );
            bottom = box.y + box.height;
            assert.ok(
              await tag
                .locator('div[dir="auto"]')
                .first()
                .evaluate((n) => n.scrollWidth <= n.clientWidth + 1),
            );
          }
        };
        await checkLevels(false);
        await tap('Short');
        await checkLevels(true);
        await tap('Close trade');
        await tap('Trade');
        await openSize();
        for (const digit of '1' + '0'.repeat(39)) await tap(digit);
        await shot('oversized');
        const done = await page.getByRole('button', { name: 'Dismiss keypad' }).boundingBox();
        assert.ok(
          done.x >= 0 && done.x + done.width <= width && done.y >= 0 && done.y + done.height <= height,
          JSON.stringify(done),
        );
        await tap('Dismiss keypad');
        await tap('Close trade');
        await page.evaluate(() => {
          window.fixture.market.maxLeverage = 3;
          window.fixture.market.metadata.isolatedOnly = true;
        });
        await tap('Trade');
        await page.getByText('Max 3×', { exact: true }).waitFor();
        await tap('Trade');
        assert.ok(await page.getByRole('button', { name: 'Cross' }).isDisabled());
        await shot('cap');
        assert.deepEqual(errors, []);
        console.log(width, 'OK');
      } catch (e) {
        console.error(await page.locator('body').innerText());
        throw e;
      }
      await page.close();
    }
  } finally {
    await browser.close();
  }
}
run().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
