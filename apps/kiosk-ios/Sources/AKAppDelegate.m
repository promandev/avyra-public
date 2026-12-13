#import "AKAppDelegate.h"
#import "AKKioskViewController.h"
#import "AKScreen.h"

@implementation AKAppDelegate

- (BOOL)application:(UIApplication *)application didFinishLaunchingWithOptions:(NSDictionary *)options {
    UIDevice.currentDevice.batteryMonitoringEnabled = YES;
    self.window = [[AKWindow alloc] initWithFrame:UIScreen.mainScreen.bounds];
    self.window.rootViewController = [AKKioskViewController new];
    [self.window makeKeyAndVisible];
    return YES;
}

- (void)applicationDidBecomeActive:(UIApplication *)application {
    application.idleTimerDisabled = YES;
    // iOS devuelve el brillo del usuario tras un bloqueo: se vuelve a poner el nuestro.
    [(AKKioskViewController *)self.window.rootViewController becameActive];
}

@end
