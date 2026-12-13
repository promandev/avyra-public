#import "AKSetupViewController.h"
#import "AKConfig.h"

@interface AKSetupViewController ()
@property (nonatomic, strong) UITextField *field;
@property (nonatomic, strong) UILabel *error;
@end

@implementation AKSetupViewController

- (UIButton *)button:(NSString *)title action:(SEL)action {
    UIButton *button = [UIButton buttonWithType:UIButtonTypeSystem];
    [button setTitle:title forState:UIControlStateNormal];
    button.titleLabel.font = [UIFont systemFontOfSize:20 weight:UIFontWeightSemibold];
    [button addTarget:self action:action forControlEvents:UIControlEventTouchUpInside];
    return button;
}

- (UILabel *)label:(NSString *)text size:(CGFloat)size color:(UIColor *)color {
    UILabel *label = [UILabel new];
    label.text = text;
    label.font = [UIFont systemFontOfSize:size];
    label.textColor = color;
    label.numberOfLines = 0;
    label.textAlignment = NSTextAlignmentCenter;
    return label;
}

- (void)viewDidLoad {
    [super viewDidLoad];
    self.view.backgroundColor = UIColor.whiteColor;

    self.field = [UITextField new];
    self.field.placeholder = @"https://…/kiosk/…";
    self.field.text = [AKConfig kioskURL].absoluteString;
    self.field.borderStyle = UITextBorderStyleRoundedRect;
    self.field.keyboardType = UIKeyboardTypeURL;
    self.field.autocorrectionType = UITextAutocorrectionTypeNo;
    self.field.autocapitalizationType = UITextAutocapitalizationTypeNone;
    self.field.clearButtonMode = UITextFieldViewModeWhileEditing;

    self.error = [self label:nil size:16 color:UIColor.redColor];

    NSMutableArray<UIView *> *views = [NSMutableArray arrayWithObjects:
        [self label:@"Dirección de la pantalla (de Avyra → Familia)" size:20 color:UIColor.blackColor],
        self.field, self.error, [self button:@"Guardar" action:@selector(save)], nil];
    if ([AKConfig kioskURL]) {
        [views addObject:[self button:@"Recargar" action:@selector(reload)]];
        [views addObject:[self button:@"Cancelar" action:@selector(cancel)]];
    }
    [views addObject:[self label:self.statusText size:15 color:UIColor.grayColor]];

    UIStackView *stack = [[UIStackView alloc] initWithArrangedSubviews:views];
    stack.axis = UILayoutConstraintAxisVertical;
    stack.spacing = 16;
    stack.translatesAutoresizingMaskIntoConstraints = NO;
    [self.view addSubview:stack];
    // Arriba, para que el teclado no tape el campo en horizontal.
    [NSLayoutConstraint activateConstraints:@[
        [stack.topAnchor constraintEqualToAnchor:self.view.topAnchor constant:48],
        [stack.centerXAnchor constraintEqualToAnchor:self.view.centerXAnchor],
        [stack.widthAnchor constraintEqualToConstant:600],
    ]];
}

- (void)save {
    NSURL *url = [AKConfig validURLFromString:self.field.text];
    if (!url) {
        self.error.text = @"La dirección tiene que empezar por https://";
        return;
    }
    [AKConfig setKioskURL:url];
    [self close:YES];
}

- (void)reload {
    [self close:YES];
}

- (void)cancel {
    [self close:NO];
}

- (void)close:(BOOL)reload {
    void (^done)(BOOL) = self.done;
    [self dismissViewControllerAnimated:YES completion:^{
        if (done) done(reload);
    }];
}

- (BOOL)prefersStatusBarHidden {
    return YES;
}

@end
