import { useState, type ComponentProps } from "react";
import { OminiInput } from "./ui";
/** Let the OS manage credentials. Visibility never changes the controlled value. */
export function PasswordInput({
  newPassword = false,
  confirmation = false,
  ...props
}: ComponentProps<typeof OminiInput> & {
  newPassword?: boolean;
  confirmation?: boolean;
}) {
  const [visible, setVisible] = useState(false);
  const label = props.accessibilityLabel ?? props.label ?? "Senha";
  return (
    <OminiInput
      {...props}
      icon="lock-closed-outline"
      secureTextEntry={!visible}
      autoCorrect={false}
      autoCapitalize="none"
      spellCheck={false}
      autoComplete={
        confirmation ? "off" : newPassword ? "new-password" : "current-password"
      }
      textContentType={newPassword || confirmation ? "newPassword" : "password"}
      importantForAutofill={confirmation ? "no" : "yes"}
      maxLength={128}
      trailingAction={{
        label: `${visible ? "Ocultar" : "Mostrar"} ${label.toLowerCase()}`,
        icon: visible ? "eye-off-outline" : "eye-outline",
        pressed: visible,
        onPress: () => setVisible((v) => !v),
        disabled: props.editable === false,
      }}
    />
  );
}
