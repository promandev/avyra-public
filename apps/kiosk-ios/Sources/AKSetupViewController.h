#import <UIKit/UIKit.h>

@interface AKSetupViewController : UIViewController

@property (nonatomic, copy) NSString *statusText;
/* Se llama al cerrar; `reload` si hay que volver a cargar la página. */
@property (nonatomic, copy) void (^done)(BOOL reload);

@end
