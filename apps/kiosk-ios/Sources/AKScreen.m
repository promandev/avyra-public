#import "AKScreen.h"
#import "AKConfig.h"

static long long lastTouch = 0;
/* Tras apagar, los toques de quien acaba de pulsar «Me voy» no cuentan. */
static const long long kGuardSeconds = 3;

@implementation AKWindow

- (void)sendEvent:(UIEvent *)event {
    // Sólo alarga un despertar en curso: empezarlo lo decide la vista negra.
    if (event.type == UIEventTypeTouches && lastTouch > 0) lastTouch = (long long)NSDate.date.timeIntervalSince1970;
    [super sendEvent:event];
}

@end

@interface AKBlankView : UIView
@property (nonatomic, copy) void (^onTouch)(void);
@end

@implementation AKBlankView

- (void)touchesEnded:(NSSet<UITouch *> *)touches withEvent:(UIEvent *)event {
    if (self.onTouch) self.onTouch();
}

@end

@interface AKScreen ()
@property (nonatomic, strong) AKBlankView *blank;
@property (nonatomic, strong) NSTimer *fade;
@property (nonatomic) long long darkSince;
@property (nonatomic) int seenAwaySeq;
@end

@implementation AKScreen

- (instancetype)initWithHostView:(UIView *)host {
    if ((self = [super init])) {
        _blank = [[AKBlankView alloc] initWithFrame:host.bounds];
        _blank.backgroundColor = UIColor.blackColor;
        _blank.autoresizingMask = UIViewAutoresizingFlexibleWidth | UIViewAutoresizingFlexibleHeight;
        _blank.hidden = YES;
        [host addSubview:_blank];
        __weak typeof(self) weakSelf = self;
        _blank.onTouch = ^{
            [weakSelf touched];
        };
    }
    return self;
}

- (void)touched {
    long long now = (long long)NSDate.date.timeIntervalSince1970;
    ak_screen_settings settings = [AKConfig screenSettings];
    if (ak_touch_ends_away(&settings, now)) {
        if (now - self.darkSince < kGuardSeconds) return;
        [AKConfig dismissAwayAt:now];
        [self apply];
        if (self.returned) self.returned();
        return;
    }
    if (!settings.wake_on_touch) return;
    lastTouch = now;
    [self apply];
}

- (BOOL)on {
    return self.blank.hidden;
}

- (void)apply {
    NSDate *now = NSDate.date;
    long long seconds = (long long)now.timeIntervalSince1970;
    NSDateComponents *time =
        [NSCalendar.currentCalendar components:NSCalendarUnitHour | NSCalendarUnitMinute fromDate:now];
    // Terminado el minuto de despertar, los toques vuelven a no contar.
    if (lastTouch > 0 && seconds - lastTouch >= AK_WAKE_SECONDS) lastTouch = 0;
    ak_screen_settings settings = [AKConfig screenSettings];
    // Un «Me voy» nuevo apaga ya, aunque quedara un vistazo de medio minuto en curso.
    if (settings.away_by_screen && settings.away_seq != self.seenAwaySeq) {
        self.seenAwaySeq = settings.away_seq;
        lastTouch = 0;
    }
    BOOL on = ak_screen_is_on(&settings, seconds, (int)(time.hour * 60 + time.minute), lastTouch) != 0;

    if (!on && self.blank.hidden) self.darkSince = seconds;
    self.blank.hidden = on;
    if (!on) [self.blank.superview bringSubviewToFront:self.blank];
    [self fadeTo:on ? [AKConfig brightness] : 0];
}

/* Unos 2 s en 30 pasos: iOS no anima el brillo por su cuenta. */
- (void)fadeTo:(CGFloat)target {
    [self.fade invalidate];
    CGFloat start = UIScreen.mainScreen.brightness;
    if (fabs(start - target) < 0.01) {
        UIScreen.mainScreen.brightness = target;
        return;
    }
    __block int step = 0;
    self.fade = [NSTimer scheduledTimerWithTimeInterval:2.0 / 30 repeats:YES block:^(NSTimer *timer) {
        step++;
        UIScreen.mainScreen.brightness = start + (target - start) * step / 30.0;
        if (step >= 30) [timer invalidate];
    }];
}

@end
