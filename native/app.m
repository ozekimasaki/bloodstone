#import "app.h"
#include <math.h>
#include <stdio.h>
#include <stdlib.h>

@class BSAppController;

static const float kFlySpeed = 4.0f;
static const float kFlyBoost = 3.0f;
static const float kFlyLookSens = 0.0025f;
static const float kFlyPitchLimit = 1.5533430f; // 89 度

enum {
    kFlyKeyW = 1u << 0,
    kFlyKeyA = 1u << 1,
    kFlyKeyS = 1u << 2,
    kFlyKeyD = 1u << 3,
    kFlyKeyQ = 1u << 4,
    kFlyKeyE = 1u << 5,
};

static unsigned int fly_key_bit(unichar c) {
    switch (c) {
        case 'w': return kFlyKeyW;
        case 'a': return kFlyKeyA;
        case 's': return kFlyKeyS;
        case 'd': return kFlyKeyD;
        case 'q': return kFlyKeyQ;
        case 'e': return kFlyKeyE;
        default: return 0;
    }
}

static NSColor *bs_color(uint32_t rgb) {
    return [NSColor colorWithSRGBRed:(CGFloat)((rgb >> 16) & 0xFF) / 255.0
                               green:(CGFloat)((rgb >> 8) & 0xFF) / 255.0
                                blue:(CGFloat)(rgb & 0xFF) / 255.0
                               alpha:1.0];
}

static void bs_frame_stats(const double *samples, int n, double *outAvg, double *outP95, double *outMax) {
    double sorted[300];
    double sum = 0.0;
    for (int i = 0; i < n; i++) {
        sorted[i] = samples[i];
        sum += samples[i];
    }
    for (int i = 1; i < n; i++) {
        double v = sorted[i];
        int j = i - 1;
        while (j >= 0 && sorted[j] > v) {
            sorted[j + 1] = sorted[j];
            j--;
        }
        sorted[j + 1] = v;
    }
    int idx = (int)ceil(0.95 * (double)n) - 1;
    if (idx < 0) idx = 0;
    if (idx > n - 1) idx = n - 1;
    *outAvg = n > 0 ? sum / (double)n : 0.0;
    *outP95 = n > 0 ? sorted[idx] : 0.0;
    *outMax = n > 0 ? sorted[n - 1] : 0.0;
}

@interface BSAppController (Input)
- (void)handleKeyDown:(NSEvent *)event;
- (void)handleKeyUp:(NSEvent *)event;
- (void)handleFlagsChanged:(NSEvent *)event;
- (void)pointerDownAt:(NSPoint)p secondary:(BOOL)secondary shift:(BOOL)shift;
- (void)pointerDraggedTo:(NSPoint)p;
- (void)pointerUpAt:(NSPoint)p;
- (void)handleScrollWheel:(NSEvent *)event;
@end

@interface BSMTKView : MTKView
@property (nonatomic, weak) BSAppController *controller;
@end

@interface BSHudView : NSView
@end

@implementation BSHudView
- (BOOL)isOpaque {
    return YES;
}
- (void)drawRect:(NSRect)dirtyRect {
    (void)dirtyRect;
    [bs_color(0x12151c) setFill];
    NSRectFill(self.bounds);
    [bs_color(0x262b36) setFill];
    NSRectFill(NSMakeRect(0.0, 0.0, self.bounds.size.width, 1.0));
}
@end

@interface BSAppController () <NSWindowDelegate> {
    bloodstone_World *_world;
    id<MTLDevice> _device;
    BSRenderer *_renderer;
    float *_frame;
    int _startWidth;
    int _startHeight;

    NSWindow *_window;
    BSMTKView *_mtkView;
    BSHudView *_hud;
    NSButton *_playButton;
    NSButton *_stepButton;
    NSButton *_resetButton;
    NSButton *_autoButton;
    NSButton *_flyButton;
    NSPopUpButton *_viewPopup;
    NSTextField *_selectionLabel;
    NSTextField *_statsLabel;
    NSTextField *_fpsLabel;
    NSTextField *_flyLabel;

    int _selection;
    BOOL _pointerHold;
    int _dragMode; // 0 なし、1 周回、2 パン
    NSPoint _lastPoint;
    CGFloat _dragDistance;

    BOOL _flyEnabled;
    int _flyCam;
    int _flyPrevActive;
    float _flyYaw;
    float _flyPitch;
    float _flyPos[3];
    float _flyFov;
    float _flyNear;
    float _flyFar;
    float _flyOrthoH;
    unsigned int _flyKeys;
    BOOL _flyShift;

    CFTimeInterval _lastFrameTime;
    CFTimeInterval _hudUpdateTime;
    double _frameTimes[300];
    int _frameTimeCount;
    int _frameTimePos;
    double _cpuTimes[300];
    int _cpuTimeCount;
    int _cpuTimePos;
    double _gpuTimeSum;
    int _gpuTimeCount;
    BOOL _perfLogged;
    double _fps;
    double _fpsP95;
    int _lastSubsteps;
    BOOL _renderErrorShown;
}
@end

@implementation BSMTKView
- (BOOL)acceptsFirstResponder {
    return YES;
}
- (BOOL)acceptsFirstMouse:(NSEvent *)event {
    (void)event;
    return YES;
}
- (void)keyDown:(NSEvent *)event {
    [self.controller handleKeyDown:event];
}
- (void)keyUp:(NSEvent *)event {
    [self.controller handleKeyUp:event];
}
- (void)flagsChanged:(NSEvent *)event {
    [self.controller handleFlagsChanged:event];
}
- (void)mouseDown:(NSEvent *)event {
    NSPoint p = [self convertPoint:event.locationInWindow fromView:nil];
    [self.controller pointerDownAt:p secondary:NO shift:(event.modifierFlags & NSEventModifierFlagShift) != 0];
}
- (void)mouseDragged:(NSEvent *)event {
    [self.controller pointerDraggedTo:[self convertPoint:event.locationInWindow fromView:nil]];
}
- (void)mouseUp:(NSEvent *)event {
    [self.controller pointerUpAt:[self convertPoint:event.locationInWindow fromView:nil]];
}
- (void)rightMouseDown:(NSEvent *)event {
    NSPoint p = [self convertPoint:event.locationInWindow fromView:nil];
    [self.controller pointerDownAt:p secondary:YES shift:NO];
}
- (void)rightMouseDragged:(NSEvent *)event {
    [self.controller pointerDraggedTo:[self convertPoint:event.locationInWindow fromView:nil]];
}
- (void)rightMouseUp:(NSEvent *)event {
    [self.controller pointerUpAt:[self convertPoint:event.locationInWindow fromView:nil]];
}
- (void)scrollWheel:(NSEvent *)event {
    [self.controller handleScrollWheel:event];
}
@end

@implementation BSAppController

- (instancetype)initWithWorld:(bloodstone_World *)world
                       device:(id<MTLDevice>)device
                     renderer:(BSRenderer *)renderer
                   startWidth:(int)width
                  startHeight:(int)height {
    self = [super init];
    if (!self) {
        return nil;
    }
    _world = world;
    _device = device;
    _renderer = renderer;
    _startWidth = width > 0 ? width : 1280;
    _startHeight = height > 0 ? height : 800;
    _frame = malloc((size_t)BS_FRAME_MAX_WORDS * sizeof(float));
    _selection = -1;
    _dragMode = 0;
    _lastFrameTime = 0;
    _hudUpdateTime = 0;
    _flyCam = -1;
    _flyPrevActive = -1;
    _flyFov = 0.785398f;
    _flyNear = 0.1f;
    _flyFar = 120.0f;
    _flyOrthoH = 16.0f;
    return self;
}

- (void)dealloc {
    free(_frame);
}

- (NSButton *)makeButton:(NSString *)title action:(SEL)action {
    NSButton *b = [NSButton buttonWithTitle:title target:self action:action];
    b.bezelStyle = NSBezelStyleRounded;
    b.controlSize = NSControlSizeSmall;
    b.font = [NSFont systemFontOfSize:12 weight:NSFontWeightRegular];
    b.refusesFirstResponder = YES;
    b.translatesAutoresizingMaskIntoConstraints = NO;
    return b;
}

- (NSTextField *)makeLabel:(NSString *)text color:(NSColor *)color {
    NSTextField *l = [NSTextField labelWithString:text];
    l.font = [NSFont systemFontOfSize:12 weight:NSFontWeightRegular];
    l.textColor = color;
    l.lineBreakMode = NSLineBreakByTruncatingTail;
    l.translatesAutoresizingMaskIntoConstraints = NO;
    return l;
}

- (void)buildMenu {
    NSMenu *mainMenu = [[NSMenu alloc] initWithTitle:@"Main"];
    NSMenuItem *appItem = [[NSMenuItem alloc] initWithTitle:@"Bloodstone" action:nil keyEquivalent:@""];
    NSMenu *appMenu = [[NSMenu alloc] initWithTitle:@"Bloodstone"];
    NSMenuItem *quitItem = [[NSMenuItem alloc] initWithTitle:@"Quit Bloodstone"
                                                      action:@selector(terminate:)
                                               keyEquivalent:@"q"];
    [appMenu addItem:quitItem];
    appItem.submenu = appMenu;
    [mainMenu addItem:appItem];
    NSApp.mainMenu = mainMenu;
}

- (void)applicationDidFinishLaunching:(NSNotification *)notification {
    (void)notification;
    [self buildMenu];

    NSRect contentRect = NSMakeRect(0, 0, _startWidth, _startHeight);
    NSWindowStyleMask mask = NSWindowStyleMaskTitled | NSWindowStyleMaskClosable |
                             NSWindowStyleMaskMiniaturizable | NSWindowStyleMaskResizable;
    _window = [[NSWindow alloc] initWithContentRect:contentRect
                                          styleMask:mask
                                            backing:NSBackingStoreBuffered
                                              defer:NO];
    _window.title = @"Bloodstone";
    _window.contentMinSize = NSMakeSize(640, 400);
    _window.backgroundColor = bs_color(0x0b0d11);
    _window.appearance = [NSAppearance appearanceNamed:NSAppearanceNameDarkAqua];
    _window.releasedWhenClosed = NO;
    _window.delegate = self;
    [_window center];

    NSView *container = [[NSView alloc] initWithFrame:contentRect];
    container.wantsLayer = YES;
    container.layer.backgroundColor = bs_color(0x0b0d11).CGColor;

    _mtkView = [[BSMTKView alloc] initWithFrame:contentRect device:_device];
    _mtkView.controller = self;
    _mtkView.colorPixelFormat = MTLPixelFormatBGRA8Unorm;
    _mtkView.depthStencilPixelFormat = MTLPixelFormatDepth32Float;
    _mtkView.sampleCount = _renderer.sampleCount;
    _mtkView.clearColor = MTLClearColorMake(0.043137, 0.050980, 0.066667, 1.0);
    _mtkView.paused = NO;
    _mtkView.enableSetNeedsDisplay = NO;
    _mtkView.delegate = self;
    if (@available(macOS 12.0, *)) {
        NSInteger maxFps = _window.screen.maximumFramesPerSecond;
        if (maxFps > 0) {
            _mtkView.preferredFramesPerSecond = maxFps;
        }
    }
    _mtkView.translatesAutoresizingMaskIntoConstraints = NO;
    [container addSubview:_mtkView];

    _playButton = [self makeButton:@"Pause" action:@selector(onPlay:)];
    _stepButton = [self makeButton:@"Step" action:@selector(onStep:)];
    _resetButton = [self makeButton:@"Reset" action:@selector(onReset:)];
    _autoButton = [self makeButton:@"Auto-orbit" action:@selector(onAuto:)];
    [_autoButton setButtonType:NSButtonTypePushOnPushOff];
    _flyButton = [self makeButton:@"Fly" action:@selector(onFly:)];
    [_flyButton setButtonType:NSButtonTypePushOnPushOff];
    _flyButton.toolTip = @"Fly camera (F): WASD move, Q/E down/up, Shift boost, drag to look";

    _viewPopup = [[NSPopUpButton alloc] initWithFrame:NSZeroRect pullsDown:NO];
    _viewPopup.controlSize = NSControlSizeSmall;
    _viewPopup.font = [NSFont systemFontOfSize:12 weight:NSFontWeightRegular];
    [_viewPopup addItemsWithTitles:@[ @"Lighting", @"Albedo", @"Normal", @"Shadow" ]];
    _viewPopup.target = self;
    _viewPopup.action = @selector(onViewPopup:);
    _viewPopup.refusesFirstResponder = YES;
    _viewPopup.translatesAutoresizingMaskIntoConstraints = NO;

    _selectionLabel = [self makeLabel:@"Selected: none" color:bs_color(0xe7e9ee)];
    _statsLabel = [self makeLabel:@"Entities 0 · Bodies 0 · Substeps 0" color:bs_color(0x9aa3b2)];
    _fpsLabel = [self makeLabel:@"-- fps" color:bs_color(0x9aa3b2)];
    _flyLabel = [self makeLabel:@"FLY" color:bs_color(0x67e8f9)];
    _flyLabel.hidden = YES;
    [_selectionLabel setContentCompressionResistancePriority:NSLayoutPriorityDefaultLow
                                             forOrientation:NSLayoutConstraintOrientationHorizontal];

    _hud = [[BSHudView alloc] initWithFrame:NSZeroRect];
    _hud.translatesAutoresizingMaskIntoConstraints = NO;
    [container addSubview:_hud];

    NSStackView *left = [NSStackView stackViewWithViews:@[ _playButton, _stepButton, _resetButton, _autoButton, _flyButton, _viewPopup ]];
    left.orientation = NSUserInterfaceLayoutOrientationHorizontal;
    left.alignment = NSLayoutAttributeCenterY;
    left.spacing = 6.0;
    left.translatesAutoresizingMaskIntoConstraints = NO;
    [_hud addSubview:left];

    NSStackView *right = [NSStackView stackViewWithViews:@[ _flyLabel, _selectionLabel, _statsLabel, _fpsLabel ]];
    right.orientation = NSUserInterfaceLayoutOrientationHorizontal;
    right.alignment = NSLayoutAttributeCenterY;
    right.spacing = 14.0;
    right.translatesAutoresizingMaskIntoConstraints = NO;
    [_hud addSubview:right];

    [NSLayoutConstraint activateConstraints:@[
        [_mtkView.leadingAnchor constraintEqualToAnchor:container.leadingAnchor],
        [_mtkView.trailingAnchor constraintEqualToAnchor:container.trailingAnchor],
        [_mtkView.topAnchor constraintEqualToAnchor:container.topAnchor],
        [_mtkView.bottomAnchor constraintEqualToAnchor:container.bottomAnchor],
        [_hud.leadingAnchor constraintEqualToAnchor:container.leadingAnchor],
        [_hud.trailingAnchor constraintEqualToAnchor:container.trailingAnchor],
        [_hud.topAnchor constraintEqualToAnchor:container.topAnchor],
        [_hud.heightAnchor constraintEqualToConstant:44.0],
        [left.leadingAnchor constraintEqualToAnchor:_hud.leadingAnchor constant:10.0],
        [left.centerYAnchor constraintEqualToAnchor:_hud.centerYAnchor],
        [right.trailingAnchor constraintEqualToAnchor:_hud.trailingAnchor constant:-10.0],
        [right.centerYAnchor constraintEqualToAnchor:_hud.centerYAnchor],
        [right.leadingAnchor constraintGreaterThanOrEqualToAnchor:left.trailingAnchor constant:12.0],
    ]];

    _window.contentView = container;
    [_window makeKeyAndOrderFront:nil];
    [NSApp activateIgnoringOtherApps:YES];
    [_window makeFirstResponder:_mtkView];

    [self updateHud];
    [self updateSelectionLabel];
}

- (BOOL)applicationShouldTerminateAfterLastWindowClosed:(NSApplication *)sender {
    (void)sender;
    return YES;
}

- (void)updateSelectionLabel {
    NSString *text = @"Selected: none";
    if (_selection >= 0) {
        float e[40];
        if (bs_entity_read(_world, _selection, e, sizeof(e) / sizeof(e[0])) == 0 && e[0] > 0.5f) {
            uint8_t name[64];
            int32_t len = bs_entity_name(_world, _selection, name, sizeof(name) - 1);
            if (len >= 0) {
                if (len > (int32_t)(sizeof(name) - 1)) {
                    len = (int32_t)(sizeof(name) - 1);
                }
                name[len] = 0;
                NSString *n = [NSString stringWithUTF8String:(const char *)name];
                if (n) {
                    text = [NSString stringWithFormat:@"Selected: %@", n];
                }
            }
        }
    }
    _selectionLabel.stringValue = text;
}

- (void)updateHud {
    float st[40];
    if (bs_world_state(_world, st, sizeof(st) / sizeof(st[0])) != 0) {
        return;
    }
    _playButton.title = st[0] > 0.5f ? @"Play" : @"Pause";
    _autoButton.state = st[10] > 0.5f ? NSControlStateValueOn : NSControlStateValueOff;
    _flyButton.state = _flyEnabled ? NSControlStateValueOn : NSControlStateValueOff;
    _flyLabel.hidden = !_flyEnabled;
    int view = (int)st[8];
    if (view < 0 || view > 3) {
        view = 0;
    }
    if (_viewPopup.indexOfSelectedItem != view) {
        [_viewPopup selectItemAtIndex:view];
    }
    _statsLabel.stringValue = [NSString stringWithFormat:@"Entities %d · Bodies %d · Substeps %d",
                                                         (int)st[13], (int)st[15], _lastSubsteps];
    int fps = (int)lround(_fps);
    if (_fps > 0.0) {
        _fpsLabel.stringValue = [NSString stringWithFormat:@"%d fps · p95 %.1f ms", fps, _fpsP95];
    } else {
        _fpsLabel.stringValue = @"-- fps";
    }
}

- (void)togglePlay {
    float st[40];
    if (bs_world_state(_world, st, sizeof(st) / sizeof(st[0])) != 0) {
        return;
    }
    bs_set_paused(_world, st[0] > 0.5f ? 0u : 1u);
    [self updateHud];
}

- (void)stepOnce {
    bs_physics_step_once(_world);
    [self updateHud];
}

- (void)resetPhysics {
    bs_physics_reset(_world);
    [self updateHud];
}

- (void)toggleAuto {
    float st[40];
    if (bs_world_state(_world, st, sizeof(st) / sizeof(st[0])) != 0) {
        return;
    }
    bs_camera_set_auto(_world, st[10] > 0.5f ? 0u : 1u);
    [self updateHud];
}

- (void)setViewMode:(int)mode {
    if (mode < 0 || mode > 3) {
        return;
    }
    bs_set_view_mode(_world, (uint32_t)mode);
    [self updateHud];
}

- (void)onPlay:(id)sender {
    (void)sender;
    [self togglePlay];
}
- (void)onStep:(id)sender {
    (void)sender;
    [self stepOnce];
}
- (void)onReset:(id)sender {
    (void)sender;
    [self resetPhysics];
}
- (void)onAuto:(id)sender {
    (void)sender;
    [self toggleAuto];
}
- (void)onViewPopup:(id)sender {
    (void)sender;
    [self setViewMode:(int)_viewPopup.indexOfSelectedItem];
}
- (void)onFly:(id)sender {
    (void)sender;
    [self toggleFly];
}

- (void)handleKeyDown:(NSEvent *)event {
    NSEventModifierFlags mods = event.modifierFlags &
        (NSEventModifierFlagCommand | NSEventModifierFlagControl | NSEventModifierFlagOption);
    if (mods != 0) {
        return;
    }
    if (event.keyCode == 49) {
        if (!event.isARepeat) {
            [self togglePlay];
        }
        return;
    }
    if (event.keyCode == 53) {
        if (_flyEnabled) {
            [self exitFly];
        }
        _selection = -1;
        [self updateSelectionLabel];
        return;
    }
    NSString *s = event.charactersIgnoringModifiers.lowercaseString;
    if (s.length == 0) {
        return;
    }
    unichar c = [s characterAtIndex:0];
    if (c == 'f') {
        if (!event.isARepeat) {
            [self toggleFly];
        }
        return;
    }
    if (_flyEnabled) {
        unsigned int bit = fly_key_bit(c);
        if (bit != 0) {
            _flyKeys |= bit;
            return;
        }
    }
    if (c == '.') {
        [self stepOnce];
    } else if (c == 'r') {
        [self resetPhysics];
    } else if (c == 'a') {
        [self toggleAuto];
    } else if (c >= '1' && c <= '4') {
        [self setViewMode:(int)(c - '1')];
    } else if (c == 'h') {
        _hud.hidden = !_hud.hidden;
    }
}

- (void)pointerDownAt:(NSPoint)p secondary:(BOOL)secondary shift:(BOOL)shift {
    _dragMode = (secondary || shift) ? 2 : 1;
    _lastPoint = p;
    _dragDistance = 0;
    _pointerHold = YES;
}

- (void)pointerDraggedTo:(NSPoint)p {
    if (_dragMode == 0) {
        return;
    }
    CGFloat dx = p.x - _lastPoint.x;
    CGFloat dy = p.y - _lastPoint.y;
    _dragDistance += hypot(dx, dy);
    _lastPoint = p;
    float webDy = (float)(-dy);
    if (_flyEnabled) {
        [self flyLookDx:(float)dx dy:webDy];
        return;
    }
    if (_dragMode == 1) {
        bs_camera_orbit(_world, (float)dx, webDy);
    } else {
        bs_camera_pan(_world, (float)dx, webDy);
    }
}

- (void)pointerUpAt:(NSPoint)p {
    if (!_flyEnabled && _dragMode == 1 && _dragDistance < 4.0) {
        NSRect b = _mtkView.bounds;
        if (b.size.width > 0 && b.size.height > 0) {
            float ndcX = (float)(p.x / b.size.width) * 2.0f - 1.0f;
            float ndcY = (float)(p.y / b.size.height) * 2.0f - 1.0f;
            int32_t hit = bs_pick(_world, ndcX, ndcY);
            _selection = hit >= 0 ? (int)hit : -1;
            [self updateSelectionLabel];
        }
    }
    _dragMode = 0;
    _pointerHold = NO;
}

- (void)handleScrollWheel:(NSEvent *)event {
    if (_flyEnabled) {
        return;
    }
    double delta = event.hasPreciseScrollingDeltas ? event.scrollingDeltaY : event.scrollingDeltaY * 33.0;
    bs_camera_zoom(_world, (float)(-delta));
}

- (void)handleKeyUp:(NSEvent *)event {
    NSString *s = event.charactersIgnoringModifiers.lowercaseString;
    if (s.length == 0) {
        return;
    }
    unsigned int bit = fly_key_bit([s characterAtIndex:0]);
    if (bit != 0) {
        _flyKeys &= ~bit;
    }
}

- (void)handleFlagsChanged:(NSEvent *)event {
    _flyShift = (event.modifierFlags & NSEventModifierFlagShift) != 0;
}

- (void)windowDidResignKey:(NSNotification *)notification {
    (void)notification;
    _flyKeys = 0;
    _flyShift = NO;
}

// ---- フライカメラ（透視投影専用） ----

- (void)flyForward:(float *)f {
    float cp = cosf(_flyPitch);
    f[0] = sinf(_flyYaw) * cp;
    f[1] = sinf(_flyPitch);
    f[2] = -cosf(_flyYaw) * cp;
}

- (void)applyFlyTransform {
    float f[3];
    [self flyForward:f];
    bs_camera_set_transform(_world, _flyCam,
                            _flyPos[0], _flyPos[1], _flyPos[2],
                            _flyPos[0] + f[0], _flyPos[1] + f[1], _flyPos[2] + f[2],
                            _flyFov, _flyNear, _flyFar, _flyOrthoH);
}

- (void)flySeedFromInfo:(const float *)info {
    _flyPos[0] = info[4];
    _flyPos[1] = info[5];
    _flyPos[2] = info[6];
    float fy = info[15];
    if (fy > 1.0f) fy = 1.0f;
    if (fy < -1.0f) fy = -1.0f;
    _flyPitch = asinf(fy);
    _flyYaw = atan2f(info[14], -info[16]);
    _flyFov = info[10];
    _flyNear = info[11];
    _flyFar = info[12];
    _flyOrthoH = info[13];
}

- (void)enterFly {
    if (_flyEnabled) {
        return;
    }
    int active = (int)bs_camera_active(_world);
    float info[20];
    BOOL hasInfo = bs_camera_info(_world, active, info, 20) == 0;
    int slot = active;
    if (hasInfo && (int)info[0] == 1) {
        // アクティブが透視投影ならそれをそのままフライカメラにする
        [self flySeedFromInfo:info];
    } else {
        float probe[20];
        if (_flyCam < 0 || bs_camera_info(_world, _flyCam, probe, 20) != 0) {
            int32_t rc = bs_camera_add(_world, 1, 0xFFFF);
            if (rc < 0) {
                return;
            }
            _flyCam = (int)rc;
        }
        slot = _flyCam;
        if (hasInfo) {
            [self flySeedFromInfo:info];
        } else {
            _flyPos[0] = 0.0f;
            _flyPos[1] = 2.0f;
            _flyPos[2] = 10.0f;
            _flyYaw = 0.0f;
            _flyPitch = 0.0f;
        }
    }
    _flyCam = slot;
    _flyPrevActive = active;
    _flyEnabled = YES;
    _flyKeys = 0;
    bs_camera_set_active(_world, slot);
    [self applyFlyTransform];
    [self updateHud];
}

- (void)exitFly {
    if (!_flyEnabled) {
        return;
    }
    _flyEnabled = NO;
    _flyKeys = 0;
    _flyShift = NO;
    float info[20];
    if (_flyPrevActive >= 0 && bs_camera_info(_world, _flyPrevActive, info, 20) == 0) {
        bs_camera_set_active(_world, _flyPrevActive);
    }
    [self updateHud];
}

- (void)toggleFly {
    if (_flyEnabled) {
        [self exitFly];
    } else {
        [self enterFly];
    }
}

- (void)flyLookDx:(float)dx dy:(float)dy {
    _flyYaw += dx * kFlyLookSens;
    _flyPitch -= dy * kFlyLookSens;
    if (_flyPitch > kFlyPitchLimit) _flyPitch = kFlyPitchLimit;
    if (_flyPitch < -kFlyPitchLimit) _flyPitch = -kFlyPitchLimit;
    [self applyFlyTransform];
}

- (void)flyTick:(float)dt {
    float fwd = 0.0f;
    float strafe = 0.0f;
    float lift = 0.0f;
    if (_flyKeys & kFlyKeyW) fwd += 1.0f;
    if (_flyKeys & kFlyKeyS) fwd -= 1.0f;
    if (_flyKeys & kFlyKeyD) strafe += 1.0f;
    if (_flyKeys & kFlyKeyA) strafe -= 1.0f;
    if (_flyKeys & kFlyKeyE) lift += 1.0f;
    if (_flyKeys & kFlyKeyQ) lift -= 1.0f;
    if (fwd != 0.0f || strafe != 0.0f || lift != 0.0f) {
        float speed = kFlySpeed * (_flyShift ? kFlyBoost : 1.0f) * dt;
        float sy = sinf(_flyYaw);
        float cy = cosf(_flyYaw);
        float mx = sy * fwd + cy * strafe;
        float mz = -cy * fwd + sy * strafe;
        float len = hypotf(mx, mz);
        if (len > 1.0f) {
            mx /= len;
            mz /= len;
        }
        _flyPos[0] += mx * speed;
        _flyPos[2] += mz * speed;
        _flyPos[1] += lift * speed;
    }
    [self applyFlyTransform];
}

- (void)mtkView:(MTKView *)view drawableSizeWillChange:(CGSize)size {
    (void)view;
    (void)size;
}

- (void)drawInMTKView:(MTKView *)view {
    @autoreleasepool {
        [self drawFrameInMTKView:view];
    }
}

- (void)drawFrameInMTKView:(MTKView *)view {
    if (!_world || !_renderer || !_mtkView || !_frame) {
        return;
    }
    CFTimeInterval cpuStart = CACurrentMediaTime();
    CFTimeInterval now = cpuStart;
    double raw = _lastFrameTime > 0 ? now - _lastFrameTime : 0.0;
    if (raw < 0) {
        raw = 0;
    }
    if (raw > 0.25) {
        raw = 0.25;
    }
    _lastFrameTime = now;
    float dt = (float)(raw > 0.05 ? 0.05 : raw);

    if (_flyEnabled) {
        [self flyTick:dt];
    } else {
        bs_camera_tick(_world, dt, _pointerHold ? 1u : 0u);
    }
    int32_t substeps = bs_physics_step(_world, dt);
    if (substeps >= 0) {
        _lastSubsteps = (int)substeps;
    }
    bs_anim_update(_world, dt);

    CGSize ds = _mtkView.drawableSize;
    int w = (int)lround(ds.width);
    int h = (int)lround(ds.height);
    if (w <= 0 || h <= 0) {
        return;
    }
    bs_set_viewport(_world, (uint32_t)w, (uint32_t)h);
    int32_t words = bs_build_frame(_world, (uint32_t)w, (uint32_t)h, 1, _frame, BS_FRAME_MAX_WORDS);
    if (words < 0) {
        return;
    }
    if (_frame[0] != (float)BS_FRAME_VERSION) {
        return;
    }
    [_renderer syncMeshesWithWorld:_world];
    [_renderer syncTexturesWithWorld:_world];
    [_renderer syncEnvironmentWithWorld:_world];
    [_renderer syncSkinMorphWithWorld:_world];

    CFTimeInterval waitStart = CACurrentMediaTime();
    id<CAMetalDrawable> drawable = _mtkView.currentDrawable;
    MTLRenderPassDescriptor *pass = _mtkView.currentRenderPassDescriptor;
    double drawableWaitMs = (CACurrentMediaTime() - waitStart) * 1000.0;
    if (!drawable || !pass) {
        return;
    }
    pass.colorAttachments[0].loadAction = MTLLoadActionClear;
    pass.colorAttachments[0].clearColor = MTLClearColorMake(0.043137, 0.050980, 0.066667, 1.0);
    pass.depthAttachment.loadAction = MTLLoadActionClear;
    pass.depthAttachment.clearDepth = 1.0;

    id<MTLCommandBuffer> cmd = [_renderer.commandQueue commandBuffer];
    NSError *err = nil;
    BOOL ok = [_renderer encodeShadowPassForFrame:_frame world:_world commandBuffer:cmd error:&err];
    if (ok) {
        ok = [_renderer encodeScenePassForFrame:_frame world:_world passDescriptor:pass commandBuffer:cmd selection:_selection error:&err];
    }
    if (!ok) {
        if (!_renderErrorShown) {
            _renderErrorShown = YES;
            fprintf(stderr, "Render error: %s\n", err.localizedDescription.UTF8String ?: "unknown");
        }
        return;
    }
    [cmd presentDrawable:drawable];
    __weak BSAppController *weakSelf = self;
    [cmd addCompletedHandler:^(id<MTLCommandBuffer> cb) {
        double gpuMs = (cb.GPUEndTime - cb.GPUStartTime) * 1000.0;
        BSAppController *strongSelf = weakSelf;
        if (!strongSelf || gpuMs <= 0.0) {
            return;
        }
        @synchronized(strongSelf) {
            strongSelf->_gpuTimeSum += gpuMs;
            strongSelf->_gpuTimeCount++;
        }
    }];
    [cmd commit];
    double cpuMs = (CACurrentMediaTime() - cpuStart) * 1000.0 - drawableWaitMs;
    if (cpuMs < 0.0) {
        cpuMs = 0.0;
    }
    _cpuTimes[_cpuTimePos] = cpuMs;
    _cpuTimePos = (_cpuTimePos + 1) % 300;
    if (_cpuTimeCount < 300) {
        _cpuTimeCount++;
    }

    if (raw > 0.0) {
        _frameTimes[_frameTimePos] = raw * 1000.0;
        _frameTimePos = (_frameTimePos + 1) % 300;
        if (_frameTimeCount < 300) {
            _frameTimeCount++;
        }
    }
    if (_hudUpdateTime == 0) {
        _hudUpdateTime = now;
    }
    if (now - _hudUpdateTime >= 0.5) {
        double avgMs = 0.0;
        double p95Ms = 0.0;
        double maxMs = 0.0;
        bs_frame_stats(_frameTimes, _frameTimeCount, &avgMs, &p95Ms, &maxMs);
        _fps = avgMs > 0.0 ? 1000.0 / avgMs : 0.0;
        _fpsP95 = p95Ms;
        _hudUpdateTime = now;
        [self updateHud];
        if (_frameTimeCount >= 300 && !_perfLogged) {
            _perfLogged = YES;
            printf("perf: frames=300 avg_ms=%.2f p95_ms=%.2f max_ms=%.2f fps=%.1f substeps=%d\n",
                   avgMs, p95Ms, maxMs, _fps, _lastSubsteps);
            double cpuAvg = 0.0, cpuP95 = 0.0, cpuMax = 0.0, gpuAvg = 0.0;
            int gpuCount = 0;
            double gpuSum = 0.0;
            @synchronized(self) {
                gpuCount = _gpuTimeCount;
                gpuSum = _gpuTimeSum;
            }
            bs_frame_stats(_cpuTimes, _cpuTimeCount, &cpuAvg, &cpuP95, &cpuMax);
            gpuAvg = gpuCount > 0 ? gpuSum / (double)gpuCount : 0.0;
            printf("perf-detail: cpu_avg_ms=%.3f cpu_p95_ms=%.3f gpu_avg_ms=%.3f shadow_passes=%llu shadow_skips=%llu\n",
                   cpuAvg, cpuP95, gpuAvg,
                   (unsigned long long)_renderer.shadowPasses,
                   (unsigned long long)_renderer.shadowSkips);
            fflush(stdout);
        }
    }
}

@end
