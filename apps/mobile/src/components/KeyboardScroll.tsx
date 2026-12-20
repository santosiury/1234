import {
  createContext,
  useContext,
  useEffect,
  useRef,
  type ComponentProps,
  type ComponentRef,
  type PropsWithChildren,
} from "react";
import {
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  TextInput,
  findNodeHandle,
} from "react-native";
import { theme } from "../theme";
const FocusContext = createContext<
  (input: ComponentRef<typeof TextInput> | null) => void
>(() => {});
export const useRevealInput = () => useContext(FocusContext);
/** One keyboard owner per screen/modal; no simultaneous native automatic insets. */
export function KeyboardScroll({
  children,
  ...props
}: PropsWithChildren<ComponentProps<typeof ScrollView>>) {
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null),
    focused = useRef<ComponentRef<typeof TextInput> | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const offset = useRef(0);
  function reveal(input: ComponentRef<typeof TextInput> | null) {
    focused.current = input;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      if (
        !focused.current ||
        Platform.OS === "web" ||
        !focused.current.isFocused()
      )
        return;
      if (Platform.OS === "ios") {
        // React Native's helper assumes the scroll view starts at the top of
        // the screen; ours starts below the safe area (notch), which left the
        // focused field under the keyboard. Measure on screen instead.
        const keyboardTop = Keyboard.metrics()?.screenY;
        if (keyboardTop == null) return; // keyboardDidShow reveals it again
        focused.current.measureInWindow((_x, y, _width, height) => {
          const hidden = y + height + theme.space.lg - keyboardTop;
          if (hidden > 0)
            scroll.current?.scrollTo({
              y: offset.current + hidden,
              animated: true,
            });
        });
        return;
      }
      const handle = findNodeHandle(focused.current);
      if (handle != null)
        scroll.current?.scrollResponderScrollNativeHandleToKeyboard(
          handle,
          theme.space.md,
          true,
        );
    }, 80);
  }
  useEffect(() => {
    const subscription = Keyboard.addListener("keyboardDidShow", () =>
      reveal(focused.current),
    );
    return () => {
      subscription.remove();
      if (timer.current) clearTimeout(timer.current);
    };
  }, []);
  return (
    <KeyboardAvoidingView
      style={{ flex: 1 }}
      behavior={Platform.OS === "ios" ? "padding" : "height"}
    >
      <FocusContext.Provider value={reveal}>
        <ScrollView
          {...props}
          ref={scroll}
          scrollEventThrottle={props.scrollEventThrottle ?? 16}
          onScroll={(event) => {
            offset.current = event.nativeEvent.contentOffset.y;
            props.onScroll?.(event);
          }}
          automaticallyAdjustKeyboardInsets={false}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode={
            Platform.OS === "ios" ? "interactive" : "on-drag"
          }
        >
          {children}
        </ScrollView>
      </FocusContext.Provider>
    </KeyboardAvoidingView>
  );
}
