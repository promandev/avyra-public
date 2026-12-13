#import <Foundation/Foundation.h>

/* Cada 10 s deja el informe en Avyra y se lleva los ajustes (POST <kiosco>/device). */
@interface AKSync : NSObject

@property (nonatomic, copy) NSDictionary * (^status)(void);
@property (nonatomic, copy) void (^received)(NSDictionary *settings);

- (void)start;
/* Preguntar ya, sin esperar al siguiente turno. */
- (void)sync;

@end
