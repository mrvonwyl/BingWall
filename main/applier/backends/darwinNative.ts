import koffi from 'koffi';
import type { DarwinNative, DarwinSetResult } from './darwin.models.js';

// koffi bindings for the darwin backend: plain Objective-C runtime calls into AppKit. Loaded only
// inside the applier child (and the opt-in integration test), never on Electron's main thread.
// NSWorkspace's wallpaper calls must run on the process's main thread, which the child's JS thread is.

const objc = koffi.load('/usr/lib/libobjc.A.dylib');
const appKit = koffi.load('/System/Library/Frameworks/AppKit.framework/AppKit');

const objc_getClass = objc.func('void *objc_getClass(const char *name)');
const sel_registerName = objc.func('void *sel_registerName(const char *name)');
const objc_autoreleasePoolPush = objc.func('void *objc_autoreleasePoolPush()');
const objc_autoreleasePoolPop = objc.func('void objc_autoreleasePoolPop(void *pool)');

// objc_msgSend must be called through a prototype that matches the method exactly (arm64 ABI),
// so there is one binding per method shape.
const send = objc.func('objc_msgSend', 'void *', ['void *', 'void *']);
const sendUInt = objc.func('objc_msgSend', 'uint64_t', ['void *', 'void *']);
const sendInt = objc.func('objc_msgSend', 'int64_t', ['void *', 'void *']);
const sendStr = objc.func('objc_msgSend', 'const char *', ['void *', 'void *']);
const sendWithPtr = objc.func('objc_msgSend', 'void *', ['void *', 'void *', 'void *']);
const sendWithCStr = objc.func('objc_msgSend', 'void *', ['void *', 'void *', 'const char *']);
const sendWithUInt = objc.func('objc_msgSend', 'void *', ['void *', 'void *', 'uint64_t']);
const sendWithBool = objc.func('objc_msgSend', 'void *', ['void *', 'void *', 'bool']);
const sendSetObjectForKey = objc.func('objc_msgSend', 'void', ['void *', 'void *', 'void *', 'void *']);
const sendSetDesktopImage = objc.func('objc_msgSend', 'bool', ['void *', 'void *', 'void *', 'void *', 'void *', koffi.out(koffi.pointer('void *'))]);

// The AppKit option keys are exported NSString * variables.
function appKitConstant(name: string): unknown {
  return koffi.decode(appKit.symbol(name, 'void *'), 'void *');
}

const NSImageScaleProportionallyUpOrDown = 3;

const selectors = new Map<string, unknown>();
function sel(name: string): unknown {
  let selector = selectors.get(name);
  if (selector === undefined) {
    selector = sel_registerName(name);
    selectors.set(name, selector);
  }
  return selector;
}

function cls(name: string): unknown {
  return objc_getClass(name);
}

function nsString(text: string): unknown {
  return sendWithCStr(cls('NSString'), sel('stringWithUTF8String:'), text);
}

function workspace(): unknown {
  return send(cls('NSWorkspace'), sel('sharedWorkspace'));
}

function screenAt(index: number): unknown {
  const screens = send(cls('NSScreen'), sel('screens'));
  if (index >= Number(sendUInt(screens, sel('count')))) {
    return null;
  }
  return sendWithUInt(screens, sel('objectAtIndex:'), index);
}

function fillOptions(): unknown {
  const options = send(cls('NSMutableDictionary'), sel('dictionary'));
  const scaling = sendWithUInt(cls('NSNumber'), sel('numberWithUnsignedInteger:'), NSImageScaleProportionallyUpOrDown);
  const clipping = sendWithBool(cls('NSNumber'), sel('numberWithBool:'), true);
  sendSetObjectForKey(options, sel('setObject:forKey:'), scaling, appKitConstant('NSWorkspaceDesktopImageScalingKey'));
  sendSetObjectForKey(options, sel('setObject:forKey:'), clipping, appKitConstant('NSWorkspaceDesktopImageAllowClippingKey'));
  return options;
}

// Every call drains its own autorelease pool: the child has no run loop that would do it.
function withPool<T>(body: () => T): T {
  const pool = objc_autoreleasePoolPush();
  try {
    return body();
  } finally {
    objc_autoreleasePoolPop(pool);
  }
}

export const darwinNative: DarwinNative = {
  screenCount() {
    return withPool(() => Number(sendUInt(send(cls('NSScreen'), sel('screens')), sel('count'))));
  },

  desktopImagePath(index) {
    return withPool(() => {
      const screen = screenAt(index);
      if (!screen) {
        return null;
      }
      const url = sendWithPtr(workspace(), sel('desktopImageURLForScreen:'), screen);
      if (!url || !sendInt(url, sel('isFileURL'))) {
        return null;
      }
      return sendStr(send(url, sel('path')), sel('UTF8String')) as string | null;
    });
  },

  setDesktopImage(index, imagePath): DarwinSetResult {
    return withPool(() => {
      const screen = screenAt(index);
      if (!screen) {
        return { ok: false, code: -1, message: `screen ${index} is gone` };
      }
      const url = sendWithPtr(cls('NSURL'), sel('fileURLWithPath:'), nsString(imagePath));
      const error = [null];
      if (sendSetDesktopImage(workspace(), sel('setDesktopImageURL:forScreen:options:error:'), url, screen, fillOptions(), error)) {
        return { ok: true };
      }
      const nsError = error[0];
      if (!nsError) {
        return { ok: false, code: 0, message: 'setDesktopImageURL failed without an error' };
      }
      const code = Number(sendInt(nsError, sel('code')));
      const message = sendStr(send(nsError, sel('localizedDescription')), sel('UTF8String')) as string | null;
      return { ok: false, code, message: message ?? `NSError ${code}` };
    });
  },
};
