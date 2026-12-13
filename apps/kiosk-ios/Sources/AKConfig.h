#import <UIKit/UIKit.h>
#import "screen_policy.h"

/* Lo único que se guarda en el iPad: la dirección, lo último que mandó Avyra y el modo. */
@interface AKConfig : NSObject

+ (NSURL *)kioskURL;
+ (void)setKioskURL:(NSURL *)url;
/* `nil` si no es https con servidor. */
+ (NSURL *)validURLFromString:(NSString *)text;

+ (NSDictionary *)settings;
/* Devuelve YES si trae una petición de recarga nueva. */
+ (BOOL)storeSettings:(NSDictionary *)settings;
+ (ak_screen_settings)screenSettings;
/* Brillo 0-1 para el modo actual de la página. */
+ (CGFloat)brightness;
/* Un toque terminó el «Me voy» vigente; `dismissedAway` es el que hay que avisar, o nil. */
+ (void)dismissAwayAt:(long long)now;
+ (NSNumber *)dismissedAway;

+ (void)setNight:(BOOL)night;

@end
