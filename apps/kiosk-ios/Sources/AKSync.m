#import "AKSync.h"
#import "AKConfig.h"

@interface AKSync ()
@property (nonatomic, strong) NSURLSession *session;
@property (nonatomic, strong) NSTimer *timer;
@end

@implementation AKSync

- (instancetype)init {
    if ((self = [super init])) {
        NSURLSessionConfiguration *configuration = NSURLSessionConfiguration.ephemeralSessionConfiguration;
        configuration.timeoutIntervalForRequest = 8;
        _session = [NSURLSession sessionWithConfiguration:configuration];
    }
    return self;
}

- (void)start {
    [self.timer invalidate];
    __weak typeof(self) weakSelf = self;
    self.timer = [NSTimer scheduledTimerWithTimeInterval:10 repeats:YES block:^(NSTimer *timer) {
        [weakSelf sync];
    }];
    [self sync];
}

- (void)sync {
    NSURL *kiosk = [AKConfig kioskURL];
    if (!kiosk || !self.status) return;

    NSMutableURLRequest *request = [NSMutableURLRequest requestWithURL:[kiosk URLByAppendingPathComponent:@"device"]];
    request.HTTPMethod = @"POST";
    [request setValue:@"application/json" forHTTPHeaderField:@"Content-Type"];
    request.HTTPBody = [NSJSONSerialization dataWithJSONObject:self.status() options:0 error:NULL];

    __weak typeof(self) weakSelf = self;
    [[self.session dataTaskWithRequest:request completionHandler:^(NSData *data, NSURLResponse *response, NSError *error) {
        if (error || !data || ((NSHTTPURLResponse *)response).statusCode != 200) return;
        id body = [NSJSONSerialization JSONObjectWithData:data options:0 error:NULL];
        if (![body isKindOfClass:NSDictionary.class] || ![body[@"v"] isEqual:@1]) return;
        // NSUserDefaults no admite NSNull.
        NSMutableDictionary *settings = [NSMutableDictionary dictionary];
        for (NSString *key in body) {
            if (body[key] != NSNull.null) settings[key] = body[key];
        }
        dispatch_async(dispatch_get_main_queue(), ^{
            if (weakSelf.received) weakSelf.received(settings);
        });
    }] resume];
}

@end
