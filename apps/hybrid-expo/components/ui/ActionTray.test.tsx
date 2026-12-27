import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { runInNewContext } from "node:vm";
import { URL } from "node:url";
import test from "node:test";
import React from "react";
import { act, create } from "react-test-renderer";
import ts from "typescript";
(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;
const require = createRequire(import.meta.url);
function load(defer?: (() => void)[], bottomInset = 10) {
  const src = ts.transpileModule(readFileSync(new URL("./ActionTray/index.tsx", import.meta.url), "utf8"), {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.CommonJS,
      jsx: ts.JsxEmit.React,
      esModuleInterop: true,
    },
  }).outputText;
  const exports: { ActionTray?: React.ComponentType<any>; TrayBackHandledByParent?: React.Context<boolean> } = {};
  let back: (() => boolean) | undefined;
  let backRegistrations = 0;
  let pan: any;
  let focused: number[] = [];
  const animationDrivers: boolean[] = [];
  const host = (name: string) => {
    const Host = React.forwardRef<any, any>((p, r) => React.createElement(name, { ...p, ref: r }, p.children));
    Host.displayName = "Stub" + name;
    return Host;
  };
  const Animated = {
    Value: class {
      v: number;
      constructor(v: number) {
        this.v = v;
      }
      setValue(v: number) {
        this.v = v;
      }
      stopAnimation() {}
    },
    timing: (v: any, o: any) => {
      animationDrivers.push(o.useNativeDriver);
      return { start: () => v.setValue(o.toValue), stop() {} };
    },
    spring: (v: any, o: any) => {
      animationDrivers.push(o.useNativeDriver);
      return { start: () => v.setValue(o.toValue), stop() {} };
    },
    parallel: (animations: any[]) => ({
      start: () => animations.forEach((a) => a.start()),
    }),
    View: host("AnimatedView"),
  };
  const keyboard: Record<string, (event?: unknown) => void> = {};
  const screen = { height: 800, width: 390 };
  const ime: { visible: boolean; frame?: { screenY: number; width: number; height: number } } = { visible: false };
  const rn: any = {
    Animated,
    AccessibilityInfo: {
      setAccessibilityFocus: (tag: number) => focused.push(tag),
    },
    findNodeHandle: (node: any) => node?.id ?? (node ? 1 : null),
    BackHandler: {
      addEventListener: (_: string, fn: () => boolean) => {
        backRegistrations += 1;
        back = fn;
        return { remove() { if (back === fn) back = undefined; } };
      },
    },
    Keyboard: {
      isVisible: () => ime.visible,
      metrics: () => ime.frame,
      dismiss() {},
      addListener: (event: string, listener: (event?: unknown) => void) => {
        keyboard[event] = listener;
        return {
          remove() {
            delete keyboard[event];
          },
        };
      },
    },
    PanResponder: {
      create: (p: any) => {
        pan = p;
        return {
          panHandlers: {
            onMoveShouldSetPanResponder: p.onMoveShouldSetPanResponder,
            onPanResponderRelease: p.onPanResponderRelease,
          },
        };
      },
    },
    Pressable: host("Pressable"),
    ScrollView: host("ScrollView"),
    Text: host("Text"),
    View: host("View"),
    useWindowDimensions: () => screen,
  };
  const transition: object = new Proxy({}, { get: () => () => transition });
  const mocks: any = {
    react: React,
    "react-native": rn,
    "react-native-safe-area-context": {
      useSafeAreaInsets: () => ({ top: 20, bottom: bottomInset }),
    },
    "react-native-reanimated": {
      __esModule: true,
      default: { View: host("MotionView") },
      Easing: { bezier: () => null },
      ReduceMotion: { System: 1 },
      LinearTransition: transition, SlideOutDown:transition,
      useReducedMotion: () => false,
    },
    "@/theme": { tokens: { colors: { walletCore: "#031F2C" } } },
  };
  runInNewContext(
    src,
    {
      exports,
      React,
      require: (n: string) => {
        if (n in mocks) return mocks[n];
        return require(n);
      },
      setTimeout,
      clearTimeout,
      requestAnimationFrame: (callback: () => void) => {
        if (defer) defer.push(callback);
        else callback();
        return 1;
      },
    },
    { filename: "ActionTray.fixture.js" },
  );
  return {
    keyboard,
    screen,
    ime,
    Component: exports.ActionTray!,
    backContext: exports.TrayBackHandledByParent!,
    get back() {
      return back;
    },
    get pan() {
      return pan;
    },
    focused,
    animationDrivers,
    get backRegistrations() {
      return backRegistrations;
    },
  };
}
test("ActionTray dismisses by handle drag and invokes controlled close", async () => {
  const l = load();
  let closed = 0;
  let r: any;
  await act(async () => {
    r = create(
      React.createElement(
        l.Component,
        { visible: true, title: "Picker", onDismiss: () => closed++ },
        React.createElement("Row"),
      ),
    );
  });
  assert.ok(r.root.findAllByProps({ accessibilityLabel: "Close" }).length >= 2);
  await act(async () => l.pan.onPanResponderRelease({}, { dy: 120 }));
  assert.equal(closed, 1);
  await act(async () => r.unmount());
});
test("ActionTray busy lock rejects drag and Back dismissal", async () => {
  const l = load();
  let closed = 0;
  let r: any;
  await act(async () => {
    r = create(
      React.createElement(l.Component, {
        visible: true,
        title: "Working",
        locked: true,
        onDismiss: () => closed++,
      }),
    );
  });
  await act(async () => {
    l.pan.onPanResponderRelease({}, { dy: 160 });
    l.back?.();
  });
  assert.equal(closed, 0);
  await act(async () => r.unmount());
});
test("ActionTray keeps Back registration stable and reads the latest lock and dismiss callback", async () => {
  const l = load();
  let firstClosed = 0;
  let latestClosed = 0;
  let r: any;
  await act(async () => {
    r = create(
      React.createElement(l.Component, {
        visible: true,
        title: "Picker",
        onDismiss: () => firstClosed++,
      }),
    );
  });
  assert.equal(l.backRegistrations, 1);
  await act(async () => {
    r.update(
      React.createElement(l.Component, {
        visible: true,
        title: "Picker",
        onDismiss: () => latestClosed++,
      }),
    );
  });
  assert.equal(l.backRegistrations, 1);
  await act(async () => {
    l.back?.();
  });
  assert.equal(firstClosed, 0);
  assert.equal(latestClosed, 1);
  await act(async () => {
    r.update(
      React.createElement(l.Component, {
        visible: true,
        title: "Picker",
        locked: true,
        onDismiss: () => latestClosed++,
      }),
    );
  });
  await act(async () => {
    l.back?.();
  });
  assert.equal(latestClosed, 1);
  assert.equal(l.backRegistrations, 1);
  await act(async () => r.unmount());
});
test("Wallet opts the tray and its inline picker out of Back without changing other trays", () => {
  const l = load();
  const handlers: boolean[] = [];
  function Picker() {
    handlers.push(React.useContext(l.backContext));
    return null;
  }
  const tray = (handled = false) => React.createElement(l.Component, {
    visible: true, title: "Move", walletDock: { expanded: false, setExpanded() {} },
    onDismiss() {}, backHandledByParent: handled,
  }, React.createElement(Picker));
  let tree!: ReturnType<typeof create>;
  act(() => { tree = create(tray(true)); });
  assert.equal(handlers.at(-1), true);
  assert.equal(l.backRegistrations, 0);
  act(() => tree.update(tray()));
  assert.equal(handlers.at(-1), false);
  assert.equal(l.back?.(), true);
  act(() => tree.update(tray(true)));
  assert.equal(l.back, undefined);
  act(() => tree.unmount());
});

test("ActionTray accepts interrupted visibility changes and settles at latest target", async () => {
  const l = load();
  let r: any;
  await act(async () => {
    r = create(
      React.createElement(l.Component, {
        visible: true,
        title: "Picker",
        onDismiss: () => {},
      }),
    );
  });
  await act(async () => {
    r.update(
      React.createElement(l.Component, {
        visible: false,
        title: "Picker",
        onDismiss: () => {},
      }),
    );
    r.update(
      React.createElement(l.Component, {
        visible: true,
        title: "Picker",
        onDismiss: () => {},
      }),
    );
  });
  assert.ok(r.root.findByProps({ accessibilityRole: "header" }));
  await act(async () => r.unmount());
});
test("ActionTray height and translation always use the JS animation driver", async () => {
  const l = load();
  let r: any;
  await act(async () => {
    r = create(
      React.createElement(l.Component, {
        visible: true,
        title: "Picker",
        onDismiss: () => {},
      }),
    );
  });
  assert.deepEqual(l.animationDrivers, [false]);
  await act(async () => {
    l.pan.onPanResponderMove({}, { dy: 32, dx: 0 });
    l.pan.onPanResponderRelease({}, { dy: 32, dx: 0 });
    l.pan.onPanResponderTerminate();
  });
  assert.deepEqual(l.animationDrivers, [false, false, false]);
  await act(async () => r.unmount());
});
test("ActionTray uses intrinsic content height within the host bound and restores focus when closed", async () => {
  const l = load();
  let r: any;
  const restore = React.createRef<any>();
  restore.current = { id: 42 };
  await act(async () => {
    r = create(
      React.createElement(l.Component, {
        visible: true,
        title: "Picker",
        onDismiss: () => {},
        restoreFocusRef: restore,
      }),
    );
  });
  const tray = r.root.findByProps({ accessibilityViewIsModal: true });
  assert.equal(tray.props.style.height, undefined);
  assert.equal(tray.props.style.maxHeight, '100%');
  await act(async () =>
    r.update(
      React.createElement(l.Component, {
        visible: false,
        title: "Picker",
        onDismiss: () => {},
        restoreFocusRef: restore,
      }),
    ),
  );
  assert.ok(l.focused.includes(42));
  await act(async () => r.unmount());
});

test("fixed above content stays outside the independently scrolling tray body", async () => {
  const l = load();
  let r: any;
  await act(async () => {
    r = create(
      React.createElement(
        l.Component,
        {
          visible: true,
          title: "Swap",
          onDismiss: () => {},
          above: React.createElement("TokenChart"),
        },
        React.createElement("SwapComposer"),
      ),
    );
  });
  const chart = r.root.findByType("TokenChart");
  const scroll = r.root.findByType("ScrollView");
  assert.equal(chart.parent.type, "View");
  assert.equal(scroll.findAllByType("TokenChart").length, 0);
  assert.equal(scroll.findAllByType("SwapComposer").length, 1);
  await act(async () => r.unmount());
});

test("Wallet Swap entry uses bottom inset once and dismisses via the grip", () => {
  const l = load();
  let dismissed = 0;
  let tree!: ReturnType<typeof create>;
  act(() => {
    tree = create(
      <l.Component swap entering visible title="Swap" dismissEntry={() => dismissed++} onDismiss={() => {}} />,
    );
  });
  const frame = tree.root.findAllByType("MotionView" as never).at(-1)!;
  assert.equal(frame.props.style.paddingBottom, 14);
  const grip = tree.root.findByProps({ accessibilityLabel: "Dismiss keypad" });
  assert.equal(grip.props.style.minHeight, 30);
  grip.props.onPress();
  assert.equal(dismissed, 1);
  act(() => tree.unmount());
});

test('Wallet search lifts the whole tray only by remaining keyboard overlap and restores on hide', () => {
  const l = load();
  let tree!: ReturnType<typeof create>;
  let bottom = 800;
  act(() => {
    tree = create(<l.Component visible swap searching title="Swap" onDismiss={() => {}} keyboardHandledByParent />, {
      createNodeMock: () => ({measureInWindow: (report: (...args:number[]) => void) => report(0, 80, 390, bottom - 80)}),
    });
  });
  const host = () => tree.root.findByProps({accessibilityViewIsModal: true});
  act(() => l.keyboard.keyboardDidShow({endCoordinates:{screenY:500}}));
  assert.equal(host().props.style.paddingBottom, 300);
  bottom = 500;
  act(() => host().props.onLayout({nativeEvent:{layout:{width:390}}}));
  assert.equal(host().props.style.paddingBottom, 0, 'resized Android window already ends above keyboard');
  bottom = 800;
  act(() => {
    l.keyboard.keyboardDidHide();
    host().props.onLayout({nativeEvent:{layout:{width:390}}});
  });
  assert.equal(host().props.style.paddingBottom, 0);
  act(() => tree.unmount());
});

test("first Swap tap lays out a collapsed tray then shares the chart transition", () => {
  const frames: (() => void)[] = [];
  const l = load(frames);
  let tree!: ReturnType<typeof create>;
  act(() => {
    tree = create(<l.Component swap visible title="Swap" onDismiss={() => {}} />);
  });
  const siblings = () => tree.root.findAllByType("MotionView" as never);
  assert.equal(siblings()[1].props.style.height, 0);
  act(() => frames.forEach((fn) => fn()));
  const [chart, tray] = siblings();
  assert.equal(tray.props.style.height, undefined);
  assert.ok(chart.props.layout);
  assert.equal(chart.props.layout, tray.props.layout);
  act(() => tree.unmount());
});

test("Wallet dock follows the drag, cancels to fit, expands, and respects a mid-gesture lock",()=>{
 const l=load();
 const snaps:boolean[]=[];
 let closed=0;
 let tree!:ReturnType<typeof create>;
 const render=(locked=false)=><l.Component visible title="Send" locked={locked} onDismiss={()=>closed++} walletDock={{expanded:false,setExpanded:(v:boolean)=>snaps.push(v)}}/>;
 act(()=>{tree=create(render())});
 const panel=()=>tree.root.findAllByType("MotionView" as never).at(-1)!;
 act(()=>panel().props.onLayout({nativeEvent:{layout:{height:400}}}));
 act(()=>{l.pan.onPanResponderGrant();l.pan.onPanResponderMove({},{dy:-180})});
 assert.equal(panel().props.style.height,580);
 act(()=>l.pan.onPanResponderTerminate());
 assert.equal(panel().props.style.height,undefined);
 assert.deepEqual(snaps,[]);
 act(()=>{l.pan.onPanResponderGrant();l.pan.onPanResponderRelease({},{dy:-300})});
 assert.deepEqual(snaps,[true]);
 act(()=>{l.pan.onPanResponderGrant();l.pan.onPanResponderMove({},{dy:290})});
 const old=l.pan;
 act(()=>tree.update(render(true)));
 act(()=>old.onPanResponderRelease({},{dy:290}));
 assert.equal(closed,0);
 assert.equal(panel().props.style.height,undefined);
 act(()=>tree.unmount());
});

test("a cancelled or superseded Wallet drag cannot dismiss the next selection", () => {
  const l = load();
  let closed = 0;
  let tree!: ReturnType<typeof create>;
  const render = (selectionId: number) => (
    <l.Component visible selectionId={selectionId} title="Move" onDismiss={() => closed++}
      walletDock={{ expanded: false, setExpanded() {} }} />
  );
  act(() => { tree = create(render(1)); });
  const saved = l.pan;
  const release = () => saved.onPanResponderRelease({}, { dy: 500, vy: 1 });
  act(() => {
    saved.onPanResponderGrant();
    saved.onPanResponderTerminate();
    release();
    saved.onPanResponderGrant();
  });
  act(() => tree.update(render(2)));
  act(release);
  assert.equal(closed, 0);
  act(() => {
    l.pan.onPanResponderGrant();
    l.pan.onPanResponderRelease({}, { dy: 500, vy: 1 });
  });
  assert.equal(closed, 1);
  act(() => tree.unmount());
});

test("Wallet Swap keeps one mounted form through keypad and picker focus and Back", () => {
  const {Component: Tray} = load();
  let renders = 0;
  const dock = { expanded: false, setExpanded: () => {} };
  function Form() {
    const [draft] = React.useState(() => ++renders);
    return React.createElement("Draft", {draft});
  }
  const render = (entering: boolean, searching: boolean) => (
    <Tray visible swap title="Swap" walletDock={dock} entering={entering} searching={searching} onDismiss={() => {}}>
      <Form />
    </Tray>
  );
  let tree!: ReturnType<typeof create>;
  act(() => { tree = create(render(false, false)); });
  for (const [entering, searching] of [[true,false],[false,false],[false,true],[false,false]]) {
    act(() => tree.update(render(entering, searching)));
    assert.equal(tree.root.findByType("Draft" as never).props.draft, 1);
  }
  act(() => tree.unmount());
});

for (const mode of ["Swap", "Send", "Move"]) {
  function mountEditor() {
    const l = load(undefined, 24);
    Object.assign(l.screen, { width: 432, height: 960 });
    const render = (selectionId: number, active = true) => (
      <l.Component visible title={mode} swap={mode === "Swap"} selectionId={selectionId}
        searching={active && mode === "Swap"} recipient={active && mode !== "Swap"}
        keyboardHandledByParent onDismiss={() => {}}
        walletDock={{ expanded: false, amountForm: mode !== "Swap", setExpanded: () => {} }} />
    );
    let tree!: ReturnType<typeof create>;
    act(() => { tree = create(render(1, false)); });
    return {
      ...l,
      activate: (id: number) => act(() => tree.update(render(id))),
      padding: () => {
        const views = tree.root.findAllByType("MotionView" as never);
        return [views[0].props.style.paddingBottom, views.at(-1)!.props.style.paddingBottom];
      },
      unmount: () => act(() => tree.unmount()),
    };
  }

  test(mode + " tolerates Android rounding at the inset boundary without lifting for a real gap", () => {
    const editor = mountEditor();
    editor.activate(1);
    const show = (screenY: number, height: number) => act(() =>
      editor.keyboard.keyboardDidShow({ endCoordinates: { screenY, width: 432, height } }));
    // Adjacent 895px and 896px IMEs reported at 2.5x density.
    show(602, 334);
    assert.deepEqual(editor.padding(), [358, 2]);
    show(601.5999755859375, 334.3999938964844);
    assert.deepEqual(editor.padding(), [358.4000244140625, 2]);
    show(601.2, 334.4);
    assert.deepEqual(editor.padding(), [0, 24]);
    editor.unmount();
  });

  test(mode + " reads the visible IME on activation without another show event", () => {
    const editor = mountEditor();
    editor.ime.visible = true;
    editor.ime.frame = { screenY: 600, width: 432, height: 336 };
    editor.activate(1);
    assert.deepEqual(editor.padding(), [360, 2]);
    const oldHide = editor.keyboard.keyboardDidHide;
    editor.activate(2);
    act(() => oldHide());
    assert.deepEqual(editor.padding(), [360, 2]);
    editor.ime.frame.width = 260;
    editor.activate(3);
    assert.deepEqual(editor.padding(), [0, 24]);
    editor.ime.frame.width = 432;
    editor.ime.visible = false;
    editor.activate(4);
    assert.deepEqual(editor.padding(), [0, 24]);
    editor.unmount();
  });

  test(mode + " respects floating keyboard insets without double lifting a docked keyboard", () => {
    const l = load();
    let tree!: ReturnType<typeof create>;
    let bottom = 800;
    act(() => {
      tree = create(
        <l.Component
          visible
          swap={mode === "Swap"}
          searching={mode === "Swap"}
          recipient={mode !== "Swap"}
          title={mode}
          keyboardHandledByParent
          walletDock={{ expanded: false, amountForm: mode !== "Swap", setExpanded: () => {} }}
          onDismiss={() => {}}
        />,
        {
          createNodeMock: () => ({
            measureInWindow: (report: (...args: number[]) => void) => report(0, 80, 390, bottom - 80),
          }),
        },
      );
    });
    const panel = () => tree.root.findAllByType("MotionView" as never).at(-1)!;
    const host = () => tree.root.findByProps({ accessibilityViewIsModal: true });
    const measure = () =>
      host().props.onLayout({ nativeEvent: { layout: { width: 390, height: bottom - 80 } } });
    act(() => measure());
    assert.equal(panel().props.style.paddingBottom, 10);
    act(() => l.keyboard.keyboardDidShow({ endCoordinates: { screenY: 550, width: 240, height: 145 } }));
    assert.equal(host().props.style.paddingBottom, 0);
    assert.equal(panel().props.style.paddingBottom, 10);
    act(() => l.keyboard.keyboardDidShow({ endCoordinates: { screenY: 790, width: 390, height: 10 } }));
    assert.equal(host().props.style.paddingBottom, 0);
    assert.equal(panel().props.style.paddingBottom, 10);
    act(() => l.keyboard.keyboardDidShow({ endCoordinates: { screenY: 500, width: 390, height: 300 } }));
    assert.equal(host().props.style.paddingBottom, 300);
    assert.equal(panel().props.style.paddingBottom, 2);
    bottom = 500;
    act(() => measure());
    assert.equal(host().props.style.paddingBottom, 0);
    assert.equal(panel().props.style.paddingBottom, 2);
    act(() => l.keyboard.keyboardDidHide());
    assert.equal(panel().props.style.paddingBottom, 10);
    act(() => tree.unmount());
  });
}

test("Wallet ignores retired native frames and late host measurements, including across replacement", () => {
  const l = load(undefined, 34);
  const measurements: ((...args: number[]) => void)[] = [];
  const render = (selectionId: number, searching = true, foreground = true) => (
    <l.Component visible title="Swap" swap searching={searching} foreground={foreground}
      keyboardHandledByParent selectionId={selectionId} onDismiss={() => {}}
      walletDock={{ expanded: false, setExpanded: () => {} }} />
  );
  let tree!: ReturnType<typeof create>;
  act(() => {
    tree = create(render(1), {
      createNodeMock: () => ({ measureInWindow: (report: (...args: number[]) => void) => measurements.push(report) }),
    });
  });
  const host = () => tree.root.findAllByType("MotionView" as never)[0];
  const panel = () => tree.root.findAllByType("MotionView" as never).at(-1)!;
  const layout = () => host().props.onLayout({ nativeEvent: { layout: { width: 390, height: 410 } } });
  const inset = () => [host().props.style.paddingBottom, panel().props.style.paddingBottom];
  const docked = { endCoordinates: { screenY: 500, width: 390, height: 300 } };
  const oldShow = l.keyboard.keyboardDidShow;
  const oldHide = l.keyboard.keyboardDidHide;
  act(() => oldShow({ endCoordinates: { screenY: 766, width: 390, height: 34 } }));
  assert.deepEqual(inset(), [0, 34]);
  act(() => { oldShow(docked); layout(); });
  assert.deepEqual(inset(), [300, 2]);
  const delayed = measurements.at(-1)!;
  act(() => { layout(); measurements.at(-1)!(0, 90, 390, 410); });
  act(() => delayed(0, 90, 390, 710));
  assert.deepEqual(inset(), [0, 2]);
  act(() => layout());
  const stale = measurements.at(-1)!;
  act(() => tree.update(render(1, false)));
  act(() => tree.update(render(2)));
  act(() => { oldShow(docked); stale(0, 0, 390, 525); });
  assert.deepEqual(inset(), [0, 34]);
  act(() => { l.keyboard.keyboardDidShow(docked); oldHide(); });
  assert.deepEqual(inset(), [300, 2]);
  const previous = l.keyboard.keyboardDidShow;
  act(() => tree.update(render(2, true, false)));
  assert.equal(host().props.pointerEvents, "none");
  assert.equal(host().props.importantForAccessibility, "no-hide-descendants");
  act(() => tree.update(render(2)));
  act(() => previous(docked));
  assert.deepEqual(inset(), [0, 34]);
  act(() => tree.unmount());
});

test("Asset Back pops liquidity once while a swipe dismisses the entire dock", () => {
  const l = load();
  let closed = 0;
  let popped = 0;
  let tree!: ReturnType<typeof create>;
  const render = (detail: boolean) => (
    <l.Component visible title={detail ? "Meteora" : "USDC"} onDismiss={() => closed++}
      walletDock={{ expanded: false, setExpanded: () => {}, onBack: detail ? () => popped++ : undefined }} />
  );
  act(() => { tree = create(render(true)); });
  act(() => { l.back?.(); });
  assert.equal(popped, 1);
  assert.equal(closed, 0);
  act(() => { tree.update(render(false)); });
  act(() => { l.back?.(); });
  assert.equal(closed, 1);
  act(() => { tree.update(render(true)); });
  act(() => {
    l.pan.onPanResponderGrant();
    l.pan.onPanResponderRelease({}, { dy: 500, vy: 1 });
  });
  assert.equal(closed, 2);
  assert.equal(popped, 1);
  act(() => tree.unmount());
});
