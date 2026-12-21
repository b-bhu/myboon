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
function load() {
  const src = ts.transpileModule(
    readFileSync(new URL("./ActionTray/index.tsx", import.meta.url), "utf8"),
    {
      compilerOptions: {
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.CommonJS,
        jsx: ts.JsxEmit.React,
        esModuleInterop: true,
      },
    },
  ).outputText;
  const exports: { ActionTray?: React.ComponentType<any> } = {};
  let back: (() => boolean) | undefined;
  let backRegistrations = 0;
  let pan: any;
  let focused: number[] = [];
  const animationDrivers: boolean[] = [];
  const host = (name: string) => {
    const Host = React.forwardRef<any, any>((p, r) =>
      React.createElement(name, { ...p, ref: r }, p.children),
    );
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
        return { remove() {} };
      },
    },
    Keyboard: {
      isVisible: () => false,
      dismiss() {},
      addListener: () => ({ remove() {} }),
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
    useWindowDimensions: () => ({ height: 800 }),
  };
  const mocks: any = {
    react: React,
    "react-native": rn,
    "react-native-safe-area-context": {
      useSafeAreaInsets: () => ({ top: 20, bottom: 10 }),
    },
    "react-native-reanimated": { useReducedMotion: () => false },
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
        callback();
        return 1;
      },
    },
    { filename: "ActionTray.fixture.js" },
  );
  return {
    Component: exports.ActionTray!,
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
