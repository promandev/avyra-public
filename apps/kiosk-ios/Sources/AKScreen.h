#import <UIKit/UIKit.h>

/* Ventana que anota el último toque, para alargar el minuto de «despertar». */
@interface AKWindow : UIWindow
@end

/*
 * Aplica la decisión de `screen_policy`. «Apagada» es una vista negra con el
 * brillo al mínimo; se traga el toque que la despierta.
 */
@interface AKScreen : NSObject

@property (nonatomic, readonly) BOOL on;

- (instancetype)initWithHostView:(UIView *)host;
/* Vuelve a decidir y lleva el brillo adonde toque. Se puede llamar cuando se quiera. */
/* Un toque terminó un «Me voy»: hay que avisar a Avyra y a la página. */
@property (nonatomic, copy) void (^returned)(void);
- (void)apply;

@end
