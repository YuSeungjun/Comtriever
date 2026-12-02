#import <AppKit/AppKit.h>
#import <ApplicationServices/ApplicationServices.h>

// The AX rectangles and the Electron display bounds both use global, top-left points.
static id attribute(AXUIElementRef element, CFStringRef key) {
  CFTypeRef value = NULL;
  if (AXUIElementCopyAttributeValue(element, key, &value) != kAXErrorSuccess) return nil;
  return CFBridgingRelease(value);
}

static BOOL unpack(id value, AXValueType type, void *output) {
  return value && CFGetTypeID((__bridge CFTypeRef)value) == AXValueGetTypeID()
    && AXValueGetValue((__bridge AXValueRef)value, type, output);
}

static NSDictionary *rectangle(CGRect r, CGRect editor) {
  if (!isfinite(r.origin.x) || !isfinite(r.origin.y) || !isfinite(r.size.width)
      || !isfinite(r.size.height) || r.size.height < 1 || r.size.width < 0) return nil;
  r.size.width = MAX(1, r.size.width);
  if (!CGRectIsNull(editor)) {
    r = CGRectIntersection(r, editor);
    if (CGRectIsEmpty(r)) return nil;
  }
  return @{@"x": @(r.origin.x), @"y": @(r.origin.y), @"width": @(r.size.width), @"height": @(r.size.height)};
}

static NSDictionary *textBounds(AXUIElementRef element, CFStringRef key, id parameter, CGRect editor) {
  if (!parameter) return nil;
  CFTypeRef result = NULL;
  if (AXUIElementCopyParameterizedAttributeValue(element, key, (__bridge CFTypeRef)parameter, &result) != kAXErrorSuccess) return nil;
  CGRect rect;
  return unpack(CFBridgingRelease(result), kAXValueCGRectType, &rect) ? rectangle(rect, editor) : nil;
}

static NSDictionary *rangeBounds(AXUIElementRef element, CFRange range, CGRect editor) {
  id parameter = CFBridgingRelease(AXValueCreate(kAXValueCFRangeType, &range));
  return textBounds(element, kAXBoundsForRangeParameterizedAttribute, parameter, editor);
}

static NSDictionary *focusedTextBounds(pid_t pid) {
  if (pid <= 0) return nil;
  AXUIElementRef app = AXUIElementCreateApplication(pid);
  AXUIElementSetMessagingTimeout(app, 0.15);
  static pid_t previousApp;
  if (pid != previousApp) {
    // Chromium enables its editable accessibility subtree on this request.
    AXUIElementSetAttributeValue(app, CFSTR("AXManualAccessibility"), kCFBooleanTrue);
    previousApp = pid;
  }
  id focus = attribute(app, kAXFocusedUIElementAttribute);
  CFRelease(app);
  if (!focus) return nil;
  AXUIElementRef element = (__bridge AXUIElementRef)focus;
  AXUIElementSetMessagingTimeout(element, 0.15);
  NSString *role = attribute(element, kAXRoleAttribute);
  if (![@[@"AXTextField", @"AXTextArea", @"AXComboBox", @"AXSearchField"] containsObject:role ?: @""]
      && ![attribute(element, CFSTR("AXEditable")) isEqual:@YES]) return nil;
  CGPoint p; CGSize s;
  CGRect editor = CGRectNull;
  if (unpack(attribute(element, kAXPositionAttribute), kAXValueCGPointType, &p)
      && unpack(attribute(element, kAXSizeAttribute), kAXValueCGSizeType, &s)
      && s.width > 0 && s.height > 0) editor = (CGRect){p, s};
  CFRange range = CFRangeMake(kCFNotFound, 0);
  BOOL hasRange = unpack(attribute(element, kAXSelectedTextRangeAttribute), kAXValueCFRangeType, &range)
    && range.location >= 0 && range.length >= 0;
  if (hasRange) {
    NSDictionary *bounds = rangeBounds(element, range, editor);
    if (bounds) return bounds;
  }
  // Web-based composers can expose only a text marker. AppKit can put the
  // insertion rect just outside a scrolled editor but still locate the last glyph.
  id marker = attribute(element, CFSTR("AXSelectedTextMarkerRange"));
  NSDictionary *marked = textBounds(element, CFSTR("AXBoundsForTextMarkerRange"), marker, editor);
  if (marked) return marked;
  if (hasRange && range.length == 0 && range.location > 0) {
    NSDictionary *previous = rangeBounds(element, CFRangeMake(range.location - 1, 1), editor);
    if (previous) return previous;
  }
  // A short input may span the window. Do not use an entire document as a target.
  return !CGRectIsNull(editor) && editor.size.height <= 96 ? rectangle(editor, CGRectNull) : nil;
}

// Query only the time of the last key press. The drag pasteboard is inspected for file types only.
int monitorInteraction(void) {
  NSPasteboard *drag = [NSPasteboard pasteboardWithName:NSPasteboardNameDrag];
  NSInteger lastChange = drag.changeCount;
  BOOL draggingFile = NO, newDrag = NO;
  pid_t typingPID = 0;
  char command[32];
  while (fgets(command, sizeof(command), stdin)) @autoreleasepool {
    BOOL down = CGEventSourceButtonState(kCGEventSourceStateCombinedSessionState, kCGMouseButtonLeft);
    NSInteger change = drag.changeCount;
    if (!down) { draggingFile = NO; newDrag = NO; }
    else {
      newDrag |= change != lastChange;
      if (newDrag && !draggingFile) draggingFile = [drag availableTypeFromArray:@[NSPasteboardTypeFileURL, @"NSFilenamesPboardType"]] != nil;
    }
    lastChange = change;
    BOOL trusted = AXIsProcessTrusted();
    NSMutableDictionary *sample = [@{@"trusted": @(trusted), @"fileDrag": @(draggingFile)} mutableCopy];
    if (trusted && strcmp(command, "typing\n") == 0) {
      double keyAge = CGEventSourceSecondsSinceLastEventType(kCGEventSourceStateCombinedSessionState, kCGEventKeyDown);
      // While a dodge can still be pending, discard it on a click or app switch.
      // Only a recent keypress needs an accessibility lookup.
      if (keyAge < 0.45 || (typingPID && keyAge < 3.5)) {
        CFRunLoopRunInMode(kCFRunLoopDefaultMode, 0.001, false);
        pid_t pid = NSWorkspace.sharedWorkspace.frontmostApplication.processIdentifier;
        double clickAge = CGEventSourceSecondsSinceLastEventType(kCGEventSourceStateCombinedSessionState, kCGEventLeftMouseDown);
        if (clickAge < keyAge || (typingPID && typingPID != pid && keyAge >= 0.45)) {
          sample[@"target"] = NSNull.null;
          typingPID = 0;
        } else if (keyAge < 0.45) {
          NSDictionary *target = focusedTextBounds(pid);
          sample[@"target"] = target ?: NSNull.null;
          typingPID = target ? pid : 0;
        }
      } else typingPID = 0;
    } else typingPID = 0;
    NSData *data = [NSJSONSerialization dataWithJSONObject:sample options:0 error:nil];
    fwrite(data.bytes, 1, data.length, stdout);
    putchar('\n'); fflush(stdout);
  }
  return 0;
}
