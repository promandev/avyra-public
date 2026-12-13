#import <WebKit/WebKit.h>
#import "AKKioskViewController.h"
#import "AKConfig.h"
#import "AKScreen.h"
#import "AKSetupViewController.h"
#import "AKSync.h"

/* WKUserContentController retiene a su manejador: se le da un intermediario débil. */
@interface AKWeakHandler : NSObject <WKScriptMessageHandler>
@property (nonatomic, weak) id<WKScriptMessageHandler> target;
@end

@implementation AKWeakHandler
- (void)userContentController:(WKUserContentController *)controller didReceiveScriptMessage:(WKScriptMessage *)message {
    [self.target userContentController:controller didReceiveScriptMessage:message];
}
@end

static NSString *const kOfflineText = @"Sin conexión · reintentando…";
static NSString *const kBrokenText = @"Este enlace del kiosco ya no funciona. Mantén 4 dedos 5 s para cambiarlo.";

@interface AKKioskViewController () <WKNavigationDelegate, WKScriptMessageHandler, UIGestureRecognizerDelegate>
@property (nonatomic, strong) WKWebView *web;
@property (nonatomic, strong) UILabel *banner;
@property (nonatomic, strong) AKScreen *screen;
@property (nonatomic, strong) AKSync *sync;
@property (nonatomic, strong) NSTimer *retry;
@property (nonatomic, strong) NSTimer *watchdog;
@property (nonatomic, strong) NSTimer *clock;
@property (nonatomic) NSTimeInterval backoff;
@end

@implementation AKKioskViewController

- (void)viewDidLoad {
    [super viewDidLoad];
    self.view.backgroundColor = UIColor.blackColor;
    self.backoff = 5;

    AKWeakHandler *handler = [AKWeakHandler new];
    handler.target = self;
    WKUserContentController *content = [WKUserContentController new];
    [content addScriptMessageHandler:handler name:@"avyraKiosk"];
    NSString *viewport = @"var m=document.querySelector('meta[name=viewport]');"
                          "if(m)m.setAttribute('content',m.content+', maximum-scale=1, user-scalable=no');";
    [content addUserScript:[[WKUserScript alloc] initWithSource:viewport
                                                  injectionTime:WKUserScriptInjectionTimeAtDocumentEnd
                                               forMainFrameOnly:YES]];
    WKWebViewConfiguration *configuration = [WKWebViewConfiguration new];
    configuration.userContentController = content;

    self.web = [[WKWebView alloc] initWithFrame:self.view.bounds configuration:configuration];
    self.web.autoresizingMask = UIViewAutoresizingFlexibleWidth | UIViewAutoresizingFlexibleHeight;
    self.web.navigationDelegate = self;
    self.web.allowsLinkPreview = NO;
    self.web.allowsBackForwardNavigationGestures = NO;
    self.web.scrollView.contentInsetAdjustmentBehavior = UIScrollViewContentInsetAdjustmentNever;
    [self.view addSubview:self.web];

    CGSize size = self.view.bounds.size;
    self.banner = [[UILabel alloc] initWithFrame:CGRectMake(0, size.height - 64, size.width, 64)];
    self.banner.autoresizingMask = UIViewAutoresizingFlexibleWidth | UIViewAutoresizingFlexibleTopMargin;
    self.banner.backgroundColor = [UIColor colorWithWhite:0 alpha:0.85];
    self.banner.textColor = UIColor.whiteColor;
    self.banner.textAlignment = NSTextAlignmentCenter;
    self.banner.numberOfLines = 0;
    self.banner.font = [UIFont systemFontOfSize:20];
    self.banner.hidden = YES;
    [self.view addSubview:self.banner];

    self.screen = [[AKScreen alloc] initWithHostView:self.view];

    UILongPressGestureRecognizer *gesture =
        [[UILongPressGestureRecognizer alloc] initWithTarget:self action:@selector(openSetup:)];
    gesture.numberOfTouchesRequired = 4;
    gesture.minimumPressDuration = 5;
    gesture.delegate = self;
    [self.view addGestureRecognizer:gesture];

    self.sync = [AKSync new];
    __weak typeof(self) weakSelf = self;
    self.sync.status = ^{ return [weakSelf deviceStatus]; };
    self.sync.received = ^(NSDictionary *received) {
        BOOL reload = [AKConfig storeSettings:received];
        [weakSelf.screen apply];
        if (reload) [weakSelf load];
    };
}

- (void)viewDidAppear:(BOOL)animated {
    [super viewDidAppear:animated];
    if (![AKConfig kioskURL]) {
        [self presentSetup];
    } else if (!self.clock) {
        [self startKiosk];
    }
}

- (void)startKiosk {
    __weak typeof(self) weakSelf = self;
    // Cada 5 s basta para el horario y para que caduque el minuto de despertar.
    self.clock = [NSTimer scheduledTimerWithTimeInterval:5 repeats:YES block:^(NSTimer *timer) {
        [weakSelf.screen apply];
    }];
    [self.screen apply];
    [self.sync start];
    [self load];
}

- (void)becameActive {
    if (self.clock) [self.screen apply];
}

- (NSDictionary *)deviceStatus {
    UIDevice *device = UIDevice.currentDevice;
    UIDeviceBatteryState state = device.batteryState;
    BOOL charging = state == UIDeviceBatteryStateCharging;
    return @{
        @"v" : @1,
        @"battery" : @((int)lroundf(MAX(device.batteryLevel, 0) * 100)),
        @"charging" : (charging ? @YES : @NO),
        @"external" : (charging || state == UIDeviceBatteryStateFull ? @YES : @NO),
        // Sin el servicio de batería no hay temperatura ni control de carga.
        @"temperature" : NSNull.null,
        @"screen" : self.screen.on ? @"on" : @"off",
        @"chargeControl" : @"absent",
        @"appVersion" : NSBundle.mainBundle.infoDictionary[@"CFBundleShortVersionString"] ?: @"",
    };
}

/* ---------- carga y recuperación ---------- */

- (void)load {
    NSURL *url = [AKConfig kioskURL];
    if (!url) return;
    [self.retry invalidate];
    [self.web loadRequest:[NSURLRequest requestWithURL:url
                                           cachePolicy:NSURLRequestReloadIgnoringLocalCacheData
                                       timeoutInterval:30]];
}

- (void)retryIn:(NSTimeInterval)seconds message:(NSString *)message {
    self.banner.text = message;
    self.banner.hidden = NO;
    [self.watchdog invalidate];
    [self.retry invalidate];
    __weak typeof(self) weakSelf = self;
    self.retry = [NSTimer scheduledTimerWithTimeInterval:seconds repeats:NO block:^(NSTimer *timer) {
        [weakSelf load];
    }];
}

- (void)failed {
    [self retryIn:self.backoff message:kOfflineText];
    self.backoff = MIN(self.backoff * 2, 60);
}

- (void)webView:(WKWebView *)webView didStartProvisionalNavigation:(WKNavigation *)navigation {
    [self.watchdog invalidate];
    __weak typeof(self) weakSelf = self;
    self.watchdog = [NSTimer scheduledTimerWithTimeInterval:60 repeats:NO block:^(NSTimer *timer) {
        [weakSelf load];
    }];
}

- (void)webView:(WKWebView *)webView didFailProvisionalNavigation:(WKNavigation *)navigation withError:(NSError *)error {
    [self navigationFailed:error];
}

- (void)webView:(WKWebView *)webView didFailNavigation:(WKNavigation *)navigation withError:(NSError *)error {
    [self navigationFailed:error];
}

- (void)navigationFailed:(NSError *)error {
    // Canceladas: las nuestras (otro origen, 404; 102) o una carga que sustituye a otra.
    if (error.code == NSURLErrorCancelled || error.code == 102) return;
    [self failed];
}

- (void)webViewWebContentProcessDidTerminate:(WKWebView *)webView {
    [self load];
}

- (void)webView:(WKWebView *)webView
    decidePolicyForNavigationAction:(WKNavigationAction *)action
                    decisionHandler:(void (^)(WKNavigationActionPolicy))decisionHandler {
    NSURL *url = action.request.URL;
    NSURL *kiosk = [AKConfig kioskURL];
    BOOL same = [url.scheme.lowercaseString isEqualToString:kiosk.scheme.lowercaseString] &&
                [url.host.lowercaseString isEqualToString:kiosk.host.lowercaseString] &&
                (url.port ?: @443).integerValue == (kiosk.port ?: @443).integerValue;
    BOOL blank = [url.absoluteString isEqualToString:@"about:blank"];
    decisionHandler(same || blank ? WKNavigationActionPolicyAllow : WKNavigationActionPolicyCancel);
}

- (void)webView:(WKWebView *)webView
    decidePolicyForNavigationResponse:(WKNavigationResponse *)response
                      decisionHandler:(void (^)(WKNavigationResponsePolicy))decisionHandler {
    NSInteger status = [response.response isKindOfClass:NSHTTPURLResponse.class]
                           ? ((NSHTTPURLResponse *)response.response).statusCode
                           : 200;
    if (!response.forMainFrame || (status != 404 && status < 500)) {
        decisionHandler(WKNavigationResponsePolicyAllow);
        return;
    }
    decisionHandler(WKNavigationResponsePolicyCancel);
    if (status == 404) {
        [self retryIn:60 message:kBrokenText];
    } else {
        [self failed];
    }
}

- (void)webView:(WKWebView *)webView didFinishNavigation:(WKNavigation *)navigation {
    webView.scrollView.pinchGestureRecognizer.enabled = NO;
}

/* ---------- puente con la página ---------- */

- (void)userContentController:(WKUserContentController *)controller didReceiveScriptMessage:(WKScriptMessage *)message {
    NSDictionary *body = message.body;
    if (![body isKindOfClass:NSDictionary.class] || ![body[@"version"] isEqual:@1]) return;

    if ([body[@"type"] isEqual:@"ready"]) {
        [self.watchdog invalidate];
        [self.retry invalidate];
        self.backoff = 5;
        self.banner.hidden = YES;
    } else if ([body[@"type"] isEqual:@"mode"]) {
        BOOL night = [body[@"mode"] isEqual:@"night"];
        if (!night && ![body[@"mode"] isEqual:@"day"]) return;
        [AKConfig setNight:night];
        [self.screen apply];
    }
}

/* ---------- ajustes ocultos ---------- */

- (BOOL)gestureRecognizer:(UIGestureRecognizer *)recognizer
    shouldRecognizeSimultaneouslyWithGestureRecognizer:(UIGestureRecognizer *)other {
    return YES;
}

- (void)openSetup:(UILongPressGestureRecognizer *)recognizer {
    if (recognizer.state == UIGestureRecognizerStateBegan) [self presentSetup];
}

- (void)presentSetup {
    if (self.presentedViewController) return;
    AKSetupViewController *setup = [AKSetupViewController new];
    NSDictionary *status = [self deviceStatus];
    setup.statusText = [NSString stringWithFormat:@"Batería %@ %% · versión %@", status[@"battery"], status[@"appVersion"]];
    __weak typeof(self) weakSelf = self;
    setup.done = ^(BOOL reload) {
        if (![AKConfig kioskURL]) return;
        if (!weakSelf.clock) {
            [weakSelf startKiosk];
        } else if (reload) {
            [weakSelf.sync start];
            [weakSelf load];
        }
    };
    [self presentViewController:setup animated:YES completion:nil];
}

- (BOOL)prefersStatusBarHidden {
    return YES;
}

- (UIInterfaceOrientationMask)supportedInterfaceOrientations {
    return UIInterfaceOrientationMaskAllButUpsideDown;
}

@end
