#import "AKConfig.h"

static NSString *const kURL = @"kioskURL";
static NSString *const kSettings = @"settings";
static NSString *const kNight = @"night";
static NSString *const kDismissed = @"dismissedAwaySeq";
/* Cuánto se ve la pantalla al volver aunque sea hora de apagado. */
static const long long kWelcomeSeconds = 60;
static long long welcomeUntil = 0;

static NSInteger number(NSDictionary *dictionary, NSString *key, NSInteger fallback) {
    id value = dictionary[key];
    return [value isKindOfClass:NSNumber.class] ? [value integerValue] : fallback;
}

@implementation AKConfig

+ (NSUserDefaults *)store {
    return NSUserDefaults.standardUserDefaults;
}

+ (NSURL *)kioskURL {
    return [self validURLFromString:[self.store stringForKey:kURL]];
}

+ (void)setKioskURL:(NSURL *)url {
    [self.store setObject:url.absoluteString forKey:kURL];
    [self.store removeObjectForKey:kSettings];
    [self.store removeObjectForKey:kDismissed];
}

+ (NSURL *)validURLFromString:(NSString *)text {
    NSString *trimmed = [text stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet];
    if (trimmed.length == 0) return nil;
    NSURL *url = [NSURL URLWithString:trimmed];
    if (![url.scheme.lowercaseString isEqualToString:@"https"] || url.host.length == 0) return nil;
    return url;
}

+ (NSDictionary *)settings {
    return [self.store dictionaryForKey:kSettings] ?: @{};
}

+ (BOOL)storeSettings:(NSDictionary *)settings {
    NSDictionary *previous = [self.store dictionaryForKey:kSettings];
    // Sin ajustes previos no hay nada que recargar: sólo se toma nota del contador.
    BOOL reload = previous != nil && number(settings, @"reloadSeq", 0) > number(previous, @"reloadSeq", 0);
    [self.store setObject:settings forKey:kSettings];
    return reload;
}

+ (ak_screen_settings)screenSettings {
    NSDictionary *d = self.settings;
    ak_screen_settings s = ak_screen_defaults();
    NSString *state = [d[@"screenOverride"] isKindOfClass:NSString.class] ? d[@"screenOverride"] : @"auto";
    s.away = (int)number(d, @"away", s.away);
    s.override_state = [state isEqualToString:@"on"] ? AK_OVERRIDE_ON
                     : [state isEqualToString:@"off"] ? AK_OVERRIDE_OFF
                     : AK_OVERRIDE_AUTO;
    s.override_until = number(d, @"overrideUntil", 0);
    s.off_start = (int)number(d, @"offStart", s.off_start);
    s.off_end = (int)number(d, @"offEnd", s.off_end);
    s.wake_on_touch = (int)number(d, @"wakeOnTouch", s.wake_on_touch);
    s.away_by_screen = (int)number(d, @"awayByScreen", 0);
    s.away_seq = (int)number(d, @"awaySeq", 0);
    // Sin ninguno terminado no puede coincidir con ningún contador.
    s.dismissed_seq = self.dismissedAway ? self.dismissedAway.intValue : -1;
    s.welcome_until = welcomeUntil;
    return s;
}

+ (void)dismissAwayAt:(long long)now {
    [self.store setInteger:number(self.settings, @"awaySeq", 0) forKey:kDismissed];
    welcomeUntil = now + kWelcomeSeconds;
}

+ (NSNumber *)dismissedAway {
    id value = [self.store objectForKey:kDismissed];
    return [value isKindOfClass:NSNumber.class] ? value : nil;
}

+ (CGFloat)brightness {
    BOOL night = [self.store boolForKey:kNight];
    NSInteger percent = number(self.settings, night ? @"nightBrightness" : @"dayBrightness", night ? 15 : 80);
    return MIN(MAX(percent, 1), 100) / 100.0;
}

+ (void)setNight:(BOOL)night {
    [self.store setBool:night forKey:kNight];
}

@end
