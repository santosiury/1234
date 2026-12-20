import { useCallback, useEffect, useMemo, useRef, useState, type ComponentProps, type ReactNode } from "react";
import {
  Animated,
  LayoutAnimation,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type TextStyle,
  UIManager,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Ionicons from "@expo/vector-icons/Ionicons";
import {
  FINANCE_CATEGORY_LABELS,
  FINANCE_JOB_NAME_MAX,
  FINANCE_MAX_DATE,
  FINANCE_MIN_DATE,
  addDays,
  addMonths,
  centsFromDigits,
  formatBrl,
  financeStatusLabel,
  formatFinanceDate,
  formatFinanceMonth,
  monthOf,
  type FinanceEntry,
  type FinanceLinkableRequest,
} from "@omini/shared";
import { useSession } from "../auth/session";
import { Header, OminiInput, PrimaryButton, TextButton, ui } from "../components/ui";
import { HelpButton } from "../marketplace/provider/FlowUI";
import { useRemote } from "../marketplace/hooks";
import { theme } from "../theme";
import { FinanceApi } from "./api";
import { setValuesHidden, useValuesHidden } from "./state";

type IconName = ComponentProps<typeof Ionicons>["name"];

// Older Android builds need this for the drop-down animation; elsewhere it is a no-op.
if (Platform.OS === "android") UIManager.setLayoutAnimationEnabledExperimental?.(true);

export function useFinanceApi() {
  const { manager, state } = useSession();
  return useMemo(
    () => new FinanceApi(manager),
    [manager, state.user?.id, state.entryRevision],
  );
}

/** An amount, or a mask when "Ocultar valores" is on. */
export function Money({
  cents,
  sign = false,
  style,
}: {
  cents: number;
  sign?: boolean;
  style?: StyleProp<TextStyle>;
}) {
  const hidden = useValuesHidden();
  const value = formatBrl(cents, { sign });
  return (
    <Text
      style={style}
      accessibilityLabel={hidden ? "Valor oculto" : spoken(cents, sign)}
    >
      {hidden ? "R$ ••••" : value}
    </Text>
  );
}
/** Screen readers hear "menos" / "mais" instead of a bare symbol. */
function spoken(cents: number, sign: boolean) {
  const value = formatBrl(Math.abs(cents));
  if (cents < 0) return `menos ${value}`;
  return sign && cents > 0 ? `mais ${value}` : value;
}

/** Header of every finance screen: back, hide values and help. */
export function FinanceHeader({
  title,
  subtitle,
  onBack,
}: {
  title: string;
  subtitle?: string;
  onBack: () => void;
}) {
  return (
    <Header
      title={title}
      subtitle={subtitle}
      back
      onBack={onBack}
      action={
        <View style={ui.row}>
          <HideValuesButton />
          <HelpButton topic="finance" />
        </View>
      }
    />
  );
}

export function HideValuesButton() {
  const hidden = useValuesHidden();
  return (
    <Pressable
      accessibilityRole="switch"
      accessibilityLabel="Ocultar valores"
      accessibilityState={{ checked: hidden }}
      onPress={() => setValuesHidden(!hidden)}
      style={({ pressed }) => ({
        minWidth: 44,
        minHeight: 44,
        alignItems: "center",
        justifyContent: "center",
        borderRadius: theme.radii.pill,
        backgroundColor: pressed ? theme.colors.border : theme.colors.surface,
      })}
    >
      <Ionicons
        name={hidden ? "eye-off-outline" : "eye-outline"}
        size={22}
        color={theme.colors.ink}
        accessible={false}
      />
    </Pressable>
  );
}

type ChoiceOption<T extends string> = {
  value: T;
  label: string;
  icon?: IconName;
  /** Second line in a drop-down list (e.g. a masked CPF). */
  detail?: string;
};

/** One choice among a few, as large buttons (radio semantics). */
export function Choices<T extends string>({
  label,
  options,
  value,
  onChange,
  error,
}: {
  label: string;
  options: readonly ChoiceOption<T>[];
  value: T | null;
  onChange: (value: T) => void;
  error?: string;
}) {
  return (
    <View style={{ gap: theme.space.xs }} accessibilityRole="radiogroup" accessibilityLabel={label}>
      <Text style={labelStyle}>{label}</Text>
      <View style={ui.grid}>
        {options.map((option) => (
          <Chip
            key={option.value}
            option={option}
            role="radio"
            selected={option.value === value}
            error={!!error}
            onPress={() => onChange(option.value)}
          />
        ))}
      </View>
      {error && <FieldError message={error} />}
    </View>
  );
}

function Chip<T extends string>({
  option,
  role,
  selected,
  error,
  onPress,
}: {
  option: ChoiceOption<T>;
  role: "radio" | "checkbox";
  selected: boolean;
  error: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole={role}
      accessibilityLabel={option.label}
      accessibilityState={{ checked: selected }}
      onPress={onPress}
      style={({ pressed }) => ({
        flexDirection: "row",
        alignItems: "center",
        gap: theme.space.xxs,
        minHeight: 44,
        maxWidth: "100%",
        paddingHorizontal: theme.space.sm,
        paddingVertical: theme.space.xxs,
        borderRadius: theme.radii.pill,
        borderWidth: 1,
        borderColor: selected
          ? theme.colors.ink
          : error
            ? theme.colors.danger
            : theme.colors.inputBorder,
        backgroundColor: selected ? theme.colors.accent : theme.colors.surface,
        opacity: pressed ? 0.8 : 1,
      })}
    >
      {(option.icon || (role === "checkbox" && selected)) && (
        <Ionicons
          name={role === "checkbox" && selected ? "checkmark" : option.icon!}
          size={18}
          color={theme.colors.ink}
          accessible={false}
        />
      )}
      <Text
        style={{
          flexShrink: 1,
          fontFamily: selected ? theme.fonts.semibold : theme.fonts.regular,
          fontSize: theme.type.small,
          color: theme.colors.ink,
        }}
      >
        {option.label}
      </Text>
    </Pressable>
  );
}

const labelStyle: TextStyle = {
  fontFamily: theme.fonts.semibold,
  fontSize: theme.type.small,
  color: theme.colors.ink,
};

export function FieldError({ message }: { message: string }) {
  return (
    <Text
      accessibilityLiveRegion="polite"
      style={[ui.small, { color: theme.colors.danger }]}
    >
      {message}
    </Text>
  );
}

/** Tappable section title with a chevron, like the service categories. */
export function ToggleHeader({
  title,
  detail,
  open,
  onToggle,
}: {
  title: string;
  detail: string;
  open: boolean;
  onToggle: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${title}. ${detail}.`}
      accessibilityHint={open ? "Esconde a lista" : "Mostra a lista"}
      accessibilityState={{ expanded: open }}
      onPress={onToggle}
      style={({ pressed }) => [
        ui.row,
        { minHeight: 48, opacity: pressed ? 0.7 : 1 },
      ]}
    >
      <View style={{ flex: 1, minWidth: 0, gap: theme.space.xxs }}>
        <Text accessibilityRole="header" style={ui.section}>
          {title}
        </Text>
        <Text style={ui.small}>{detail}</Text>
      </View>
      <Ionicons
        name={open ? "chevron-up" : "chevron-down"}
        size={20}
        color={theme.colors.ink}
        accessible={false}
      />
    </Pressable>
  );
}

/** Keypad amount: digits fill from the cents, so "1500" reads R$ 15,00. */
export function AmountField({
  cents,
  onChange,
  error,
  label = "Valor",
  accessibilityLabel = "Valor em reais",
}: {
  cents: number;
  onChange: (cents: number) => void;
  error?: string;
  label?: string;
  accessibilityLabel?: string;
}) {
  return (
    <View style={{ gap: theme.space.xs }}>
      <OminiInput
        label={label}
        accessibilityLabel={accessibilityLabel}
        keyboardType="number-pad"
        inputMode="numeric"
        value={formatBrl(cents)}
        onChangeText={(value) => onChange(centsFromDigits(value))}
        error={!!error}
        style={{ fontFamily: theme.fonts.bold, fontSize: theme.type.section }}
      />
      {error && <FieldError message={error} />}
    </View>
  );
}

const WEEKDAYS = [
  { short: "D", name: "domingo" },
  { short: "S", name: "segunda-feira" },
  { short: "T", name: "terça-feira" },
  { short: "Q", name: "quarta-feira" },
  { short: "Q", name: "quinta-feira" },
  { short: "S", name: "sexta-feira" },
  { short: "S", name: "sábado" },
];

const utcOf = (date: string) => {
  const [y, m, d] = date.split("-").map(Number);
  return Date.UTC(y, m - 1, d);
};
/** Whole days from `today` to `date` (negative when it already passed). */
export function daysFrom(today: string, date: string) {
  return Math.round((utcOf(date) - utcOf(today)) / 86_400_000);
}
const weekdayOf = (date: string) => new Date(utcOf(date)).getUTCDay();
/** "quinta-feira, 18 de dezembro de 2026". */
function spokenDate(date: string) {
  const day = Number(date.slice(8, 10));
  return `${WEEKDAYS[weekdayOf(date)].name}, ${day} de ${formatFinanceMonth(monthOf(date))}`;
}

/**
 * A month on screen: tap a day to choose it. Days after `latest` (a date that
 * cannot be in the future) are shown but cannot be chosen.
 */
export function CalendarPicker({
  value,
  today,
  latest,
  latestHint,
  onPick,
}: {
  value: string | null;
  today: string;
  latest?: string;
  /** Says where a later date goes, shown once the calendar cannot go further. */
  latestHint?: string;
  onPick: (date: string) => void;
}) {
  const [month, setMonth] = useState(monthOf(value ?? today));
  const last = latest ? monthOf(latest) : monthOf(FINANCE_MAX_DATE);
  const first = monthOf(FINANCE_MIN_DATE);
  const start = `${month}-01`;
  const length = daysFrom(start, `${addMonths(month, 1)}-01`);
  const cells: (string | null)[] = [
    ...Array.from({ length: weekdayOf(start) }, () => null),
    ...Array.from({ length }, (_, i) => addDays(start, i)),
  ];
  while (cells.length % 7 !== 0) cells.push(null);
  const weeks = Array.from({ length: cells.length / 7 }, (_, i) => cells.slice(i * 7, i * 7 + 7));
  const title = formatFinanceMonth(month);
  return (
    <View style={{ gap: theme.space.xs }}>
      <View style={[ui.row, { justifyContent: "space-between" }]}>
        <MonthButton
          icon="chevron-back"
          label="Mês anterior"
          disabled={month <= first}
          onPress={() => setMonth(addMonths(month, -1))}
        />
        <Text
          accessibilityRole="header"
          accessibilityLiveRegion="polite"
          style={[ui.text, { flex: 1, textAlign: "center", color: theme.colors.ink, fontFamily: theme.fonts.semibold }]}
        >
          {title.charAt(0).toUpperCase() + title.slice(1)}
        </Text>
        <MonthButton
          icon="chevron-forward"
          label="Próximo mês"
          disabled={month >= last}
          onPress={() => setMonth(addMonths(month, 1))}
        />
      </View>
      {!!latest && !!latestHint && month >= last && (
        <View
          style={[
            ui.row,
            {
              alignItems: "flex-start",
              gap: theme.space.xs,
              padding: theme.space.sm,
              borderRadius: theme.radii.medium,
              backgroundColor: theme.colors.pale,
            },
          ]}
        >
          <Ionicons name="information-circle-outline" size={20} color={theme.colors.ink} accessible={false} />
          <Text accessibilityLiveRegion="polite" style={[ui.small, { flex: 1, color: theme.colors.ink }]}>
            {latestHint}
          </Text>
        </View>
      )}
      <View style={{ flexDirection: "row" }} accessible={false} importantForAccessibility="no-hide-descendants">
        {WEEKDAYS.map((day, index) => (
          <Text key={index} style={[ui.small, { flex: 1, textAlign: "center", fontFamily: theme.fonts.semibold }]}>
            {day.short}
          </Text>
        ))}
      </View>
      {weeks.map((week, index) => (
        <View key={index} style={{ flexDirection: "row" }}>
          {week.map((date, slot) =>
            date ? (
              <Day
                key={date}
                date={date}
                selected={date === value}
                isToday={date === today}
                disabled={!!latest && date > latest}
                onPress={() => onPick(date)}
              />
            ) : (
              <View key={`blank:${slot}`} style={{ flex: 1 }} />
            ),
          )}
        </View>
      ))}
      <Text style={[ui.small, { textAlign: "center" }]}>
        {value ? `Escolhido: ${formatFinanceDate(value)}. ` : ""}Toque no dia.
      </Text>
    </View>
  );
}

function MonthButton({
  icon,
  label,
  disabled,
  onPress,
}: {
  icon: "chevron-back" | "chevron-forward";
  label: string;
  disabled: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        minWidth: 44,
        minHeight: 44,
        alignItems: "center",
        justifyContent: "center",
        borderRadius: theme.radii.pill,
        borderWidth: 1,
        borderColor: theme.colors.border,
        opacity: disabled ? 0.35 : pressed ? 0.7 : 1,
      })}
    >
      <Ionicons name={icon} size={20} color={theme.colors.ink} accessible={false} />
    </Pressable>
  );
}

function Day({
  date,
  selected,
  isToday,
  disabled,
  onPress,
}: {
  date: string;
  selected: boolean;
  isToday: boolean;
  disabled: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${spokenDate(date)}${isToday ? ", hoje" : ""}`}
      accessibilityState={{ selected, disabled }}
      disabled={disabled}
      onPress={onPress}
      style={{ flex: 1, alignItems: "center", paddingVertical: 2 }}
    >
      {({ pressed }) => (
        <View
          style={{
            width: 44,
            maxWidth: "100%",
            height: 44,
            alignItems: "center",
            justifyContent: "center",
            borderRadius: theme.radii.pill,
            borderWidth: selected || isToday ? 1 : 0,
            borderColor: theme.colors.ink,
            backgroundColor: selected ? theme.colors.accent : pressed ? theme.colors.border : "transparent",
            opacity: disabled ? 0.3 : 1,
          }}
        >
          <Text
            style={{
              fontSize: theme.type.body,
              fontFamily: selected || isToday ? theme.fonts.bold : theme.fonts.regular,
              color: theme.colors.ink,
            }}
          >
            {Number(date.slice(8, 10))}
          </Text>
        </View>
      )}
    </Pressable>
  );
}

/**
 * A date with shortcuts. `shortcuts` are day offsets from today (0 = hoje);
 * "Outra data" opens a calendar to tap the day.
 */
export function DateField({
  label,
  value,
  today,
  latest,
  latestHint,
  shortcuts,
  onChange,
  error,
}: {
  label: string;
  value: string | null;
  today: string;
  /** The last day that can be chosen, for dates that cannot be in the future. */
  latest?: string;
  /** Where to put a later date instead (shown in the calendar). */
  latestHint?: string;
  shortcuts: readonly { days: number; label: string }[];
  onChange: (value: string | null) => void;
  error?: string;
}) {
  const presets = shortcuts.map((s) => ({ ...s, date: addDays(today, s.days) }));
  const preset = presets.find((p) => p.date === value);
  const other = value !== null && !preset;
  const [open, setOpen] = useState(false);
  return (
    <View style={{ gap: theme.space.xs }}>
      <Choices
        label={label}
        value={other ? "other" : (preset?.date ?? null)}
        options={[
          ...presets.map((p) => ({ value: p.date, label: p.label })),
          {
            value: "other",
            label: other ? formatFinanceDate(value) : "Outra data",
            icon: "calendar-outline" as const,
          },
        ]}
        onChange={(choice) => {
          if (choice === "other") setOpen(true);
          else onChange(choice);
        }}
        error={error}
      />
      <Sheet visible={open} title={label} onClose={() => setOpen(false)}>
        <CalendarPicker
          value={value}
          today={today}
          latest={latest}
          latestHint={latestHint}
          onPick={(date) => {
            onChange(date);
            setOpen(false);
          }}
        />
      </Sheet>
    </View>
  );
}

/**
 * A window that comes up over the screen. Tapping outside it, or on the
 * close button, closes it.
 */
export function Sheet({
  visible,
  title,
  onClose,
  children,
  footer,
}: {
  visible: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
}) {
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <View style={{ flex: 1, justifyContent: "flex-end" }}>
        <Pressable
          accessible={false}
          importantForAccessibility="no"
          testID="sheet-backdrop"
          onPress={onClose}
          style={[StyleSheet.absoluteFill, { backgroundColor: "rgba(16, 16, 16, 0.45)" }]}
        />
        <View
          accessibilityViewIsModal
          style={{
            maxHeight: "88%",
            gap: theme.space.sm,
            paddingTop: theme.space.md,
            paddingHorizontal: theme.space.md,
            paddingBottom: Math.max(insets.bottom, theme.space.md),
            borderTopLeftRadius: theme.radii.card,
            borderTopRightRadius: theme.radii.card,
            backgroundColor: theme.colors.surface,
          }}
        >
          <View style={ui.row}>
            <Text accessibilityRole="header" style={[ui.section, { flex: 1 }]}>
              {title}
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Fechar"
              onPress={onClose}
              style={({ pressed }) => ({
                minWidth: 44,
                minHeight: 44,
                alignItems: "center",
                justifyContent: "center",
                borderRadius: theme.radii.pill,
                backgroundColor: pressed ? theme.colors.border : theme.colors.background,
              })}
            >
              <Ionicons name="close" size={22} color={theme.colors.ink} accessible={false} />
            </Pressable>
          </View>
          <ScrollView contentContainerStyle={{ gap: theme.space.xs }} keyboardShouldPersistTaps="handled">
            {children}
          </ScrollView>
          {footer}
        </View>
      </View>
    </Modal>
  );
}

/** Smooth open and close of a list that drops down below its field. */
function animateDrop() {
  LayoutAnimation.configureNext(
    LayoutAnimation.create(220, LayoutAnimation.Types.easeInEaseOut, LayoutAnimation.Properties.opacity),
  );
}


/** Lower case without accents, to search names as people type them. */
const folded = (value: string) =>
  value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

/**
 * A field with a little arrow: tapping it drops the list down right below,
 * and the arrow turns. With `multiple`, several can be marked, then "Pronto".
 * `search` adds a search box above the list; `footer` adds an action at the
 * end of the list (it receives a function that closes it); `empty` replaces
 * the list when there is nothing to choose yet.
 */
export function SelectField<T extends string>({
  label,
  hint,
  options,
  values,
  multiple = false,
  onChange,
  error,
  display,
  placeholder = "Toque para escolher",
  search,
  empty,
  footer,
}: {
  label: string;
  hint?: string;
  options: readonly ChoiceOption<T>[];
  values: readonly T[];
  multiple?: boolean;
  onChange: (values: T[]) => void;
  error?: string;
  /** What the field shows when the value is not one of the options. */
  display?: string;
  placeholder?: string;
  /** Label of the search box (e.g. "Procurar cliente pelo nome"). */
  search?: string;
  empty?: ReactNode;
  footer?: (close: () => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const turn = useRef(new Animated.Value(0)).current;
  const chosen = options.filter((option) => values.includes(option.value));
  const text = chosen.map((option) => option.label).join(", ") || display || "";
  // Asked for by name: always there, so a long list never needs scrolling to find someone.
  const searching = !!search && options.length > 0;
  const shown = searching && query.trim()
    ? options.filter((option) => folded(option.label).includes(folded(query.trim())))
    : options;
  const toggle = (next: boolean) => {
    animateDrop();
    setOpen(next);
    Animated.timing(turn, { toValue: next ? 1 : 0, duration: 220, useNativeDriver: true }).start();
  };
  return (
    <View style={{ gap: theme.space.xs }}>
      <Text style={labelStyle}>{label}</Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${label}: ${text || "nenhum escolhido"}`}
        accessibilityHint={open ? "Fecha a lista" : "Abre a lista para escolher"}
        accessibilityState={{ expanded: open }}
        onPress={() => toggle(!open)}
        style={({ pressed }) => [
          ui.row,
          {
            minHeight: 56,
            paddingHorizontal: theme.space.md,
            paddingVertical: theme.space.xs,
            borderWidth: 1,
            borderRadius: theme.radii.medium,
            borderColor: error ? theme.colors.danger : open ? theme.colors.ink : theme.colors.inputBorder,
            backgroundColor: pressed ? theme.colors.background : theme.colors.surface,
          },
        ]}
      >
        <Text style={[ui.text, { flex: 1, color: text ? theme.colors.ink : theme.colors.muted }]}>
          {text || placeholder}
        </Text>
        <Animated.View
          style={{
            transform: [{ rotate: turn.interpolate({ inputRange: [0, 1], outputRange: ["0deg", "180deg"] }) }],
          }}
        >
          <Ionicons name="chevron-down" size={22} color={theme.colors.ink} accessible={false} />
        </Animated.View>
      </Pressable>
      {error && <FieldError message={error} />}
      {open && (
        <View
          style={{
            gap: theme.space.xs,
            padding: theme.space.xs,
            borderWidth: 1,
            borderColor: theme.colors.border,
            borderRadius: theme.radii.medium,
            backgroundColor: theme.colors.background,
          }}
        >
          {hint && <Text style={[ui.small, { paddingHorizontal: theme.space.xxs }]}>{hint}</Text>}
          {options.length === 0 && empty}
          {searching && (
            <OminiInput
              label={search}
              icon="search"
              placeholder="Digite parte do nome"
              value={query}
              onChangeText={setQuery}
              autoCorrect={false}
            />
          )}
          {searching && shown.length === 0 && (
            <Text style={[ui.small, { paddingHorizontal: theme.space.xxs }]}>Nenhum nome encontrado.</Text>
          )}
          {shown.map((option) => {
            const selected = values.includes(option.value);
            return (
              <Pressable
                key={option.value}
                accessibilityRole={multiple ? "checkbox" : "radio"}
                accessibilityLabel={option.detail ? `${option.label}, ${option.detail}` : option.label}
                accessibilityState={{ checked: selected }}
                onPress={() => {
                  if (!multiple) {
                    onChange([option.value]);
                    toggle(false);
                    return;
                  }
                  onChange(
                    selected
                      ? values.filter((value) => value !== option.value)
                      : options
                          .map((other) => other.value)
                          .filter((value) => value === option.value || values.includes(value)),
                  );
                }}
                style={({ pressed }) => [
                  ui.row,
                  {
                    minHeight: 52,
                    paddingHorizontal: theme.space.sm,
                    paddingVertical: theme.space.xs,
                    borderWidth: 1,
                    borderRadius: theme.radii.small,
                    borderColor: selected ? theme.colors.ink : theme.colors.border,
                    backgroundColor: selected ? theme.colors.pale : theme.colors.surface,
                    opacity: pressed ? 0.8 : 1,
                  },
                ]}
              >
                <View
                  style={{
                    width: 26,
                    height: 26,
                    borderRadius: multiple ? 8 : theme.radii.pill,
                    borderWidth: 2,
                    borderColor: selected ? theme.colors.ink : theme.colors.inputBorder,
                    backgroundColor: selected ? theme.colors.accent : theme.colors.surface,
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  {selected && <Ionicons name="checkmark" size={18} color={theme.colors.ink} accessible={false} />}
                </View>
                {option.icon && <Ionicons name={option.icon} size={20} color={theme.colors.ink} accessible={false} />}
                <View style={{ flex: 1 }}>
                  <Text
                    style={[
                      ui.text,
                      {
                        color: theme.colors.ink,
                        fontFamily: selected ? theme.fonts.semibold : theme.fonts.regular,
                      },
                    ]}
                  >
                    {option.label}
                  </Text>
                  {option.detail ? <Text style={ui.small}>{option.detail}</Text> : null}
                </View>
              </Pressable>
            );
          })}
          {multiple && <PrimaryButton title="Pronto" icon="checkmark" onPress={() => toggle(false)} />}
          {footer?.(() => toggle(false))}
        </View>
      )}
    </View>
  );
}

const statusIcon: Record<FinanceEntry["status"], IconName> = {
  RECEIVED: "arrow-down-circle-outline",
  PENDING: "time-outline",
  PAID: "arrow-up-circle-outline",
};

/** Relative wording only when it helps (up to a month away). */
const NEAR_DAYS = 30;
const daysText = (n: number) => `${n} ${n === 1 ? "dia" : "dias"}`;

/** "Vence amanhã", "Venceu em 10/12/2026, há 8 dias", "Previsto para hoje"… */
export function dueText(entry: FinanceEntry, today: string) {
  const due = entry.dueOn!;
  const days = daysFrom(today, due);
  const date = formatFinanceDate(due);
  if (entry.kind === "INCOME") {
    if (days < 0) return `Atrasado desde ${date}${-days <= NEAR_DAYS ? `, há ${daysText(-days)}` : ""}`;
    if (days === 0) return "Previsto para hoje";
    if (days === 1) return "Previsto para amanhã";
    return `Previsto para ${date}${days <= NEAR_DAYS ? `, daqui a ${daysText(days)}` : ""}`;
  }
  if (days === -1) return "Venceu ontem";
  if (days < 0) return `Venceu em ${date}${-days <= NEAR_DAYS ? `, há ${daysText(-days)}` : ""}`;
  if (days === 0) return "Vence hoje";
  if (days === 1) return "Vence amanhã";
  return `Vence em ${date}${days <= NEAR_DAYS ? `, daqui a ${daysText(days)}` : ""}`;
}

/**
 * What an entry is, in a few words. An expense leads with its reason and
 * where it was bought ("Material · Elétrica Silva"); an income with its
 * description.
 */
function describe(entry: FinanceEntry) {
  const reason = FINANCE_CATEGORY_LABELS[entry.category];
  const part =
    entry.installment && entry.installments
      ? `Parcela ${entry.installment} de ${entry.installments}`
      : "";
  if (entry.kind === "INCOME")
    return {
      title: entry.description,
      note: "",
      meta: [part, reason, entry.clientName ?? ""].filter(Boolean).join(" · "),
      part,
      // Marked "Serviço de fora do app" on the form: the card says so.
      origin: entry.jobId ? OUTSIDE_SERVICE : "",
    };
  return {
    title: entry.supplierName ? `${reason} · ${entry.supplierName}` : reason,
    // A description that is just the reason's name says nothing new.
    note: entry.description === reason ? "" : entry.description,
    meta: [part, entry.clientName ?? ""].filter(Boolean).join(" · "),
    part,
    origin: "",
  };
}

const OUTSIDE_SERVICE = "Serviço de fora do app";

/** "Serviço de fora do app" on a card, with the same icon as its choice. */
function OriginLine({ text }: { text: string }) {
  return (
    <View style={[ui.row, { gap: 4 }]}>
      <Ionicons name="briefcase-outline" size={14} color={theme.colors.ink} accessible={false} />
      <Text style={[ui.small, { color: theme.colors.ink }]}>{text}</Text>
    </View>
  );
}

function entryLabel(entry: FinanceEntry, today: string) {
  const income = entry.kind === "INCOME";
  const status = financeStatusLabel(entry.kind, entry.status);
  return [
    income ? "Ganho" : "Gasto",
    entry.description,
    describe(entry).part,
    describe(entry).origin,
    FINANCE_CATEGORY_LABELS[entry.category],
    status,
    whenText(entry, today),
    entry.clientName ? `Cliente ${entry.clientName}` : "",
    entry.supplierName ? `Comprado em ${entry.supplierName}` : "",
  ]
    .filter(Boolean)
    .join(". ");
}

function whenText(entry: FinanceEntry, today: string) {
  if (entry.status === "PENDING") return dueText(entry, today);
  return formatFinanceDate(
    (entry.status === "RECEIVED" ? entry.receivedOn : entry.paidOn) ?? entry.occurredOn,
  );
}

const isOverdue = (entry: FinanceEntry, today: string) =>
  entry.status === "PENDING" && entry.dueOn !== null && entry.dueOn < today;

/** One ledger line: income shows "+", expenses "-", never color alone. */
export function EntryRow({
  entry,
  today,
  onPress,
  action,
}: {
  entry: FinanceEntry;
  today: string;
  onPress?: () => void;
  action?: { label: string; onPress: () => void; busy?: boolean };
}) {
  const income = entry.kind === "INCOME";
  const overdue = isOverdue(entry, today);
  const status = financeStatusLabel(entry.kind, entry.status);
  const { title, note, meta, origin } = describe(entry);
  const label = entryLabel(entry, today);
  const body = (
    <View style={[ui.row, { alignItems: "flex-start" }]}>
      <Ionicons
        name={statusIcon[entry.status]}
        size={24}
        color={overdue ? theme.colors.danger : theme.colors.ink}
        accessible={false}
      />
      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
        <Text
          style={[ui.text, { color: theme.colors.ink, fontFamily: theme.fonts.semibold }]}
          numberOfLines={2}
        >
          {title}
        </Text>
        {!!note && (
          <Text style={[ui.small, { color: theme.colors.ink }]} numberOfLines={2}>
            {note}
          </Text>
        )}
        {!!meta && <Text style={ui.small}>{meta}</Text>}
        {!!origin && <OriginLine text={origin} />}
        <Text
          style={[
            ui.small,
            overdue && { color: theme.colors.danger, fontFamily: theme.fonts.semibold },
          ]}
        >
          {entry.status === "PENDING" ? "" : `${status} · `}
          {whenText(entry, today)}
        </Text>
      </View>
      <Money
        cents={income ? entry.amountCents : -entry.amountCents}
        sign
        style={{
          fontFamily: theme.fonts.semibold,
          fontSize: theme.type.body,
          color: income ? theme.colors.success : theme.colors.ink,
        }}
      />
    </View>
  );
  return (
    <View style={[ui.card, { gap: theme.space.sm }]}>
      {onPress ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={label}
          accessibilityHint="Abre o lançamento"
          onPress={onPress}
          style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1, minHeight: 44 })}
        >
          {body}
        </Pressable>
      ) : (
        <View accessible accessibilityLabel={label}>
          {body}
        </View>
      )}
      {action && <SettleButton entry={entry} action={action} />}
    </View>
  );
}

function SettleButton({
  entry,
  action,
}: {
  entry: FinanceEntry;
  action: { label: string; onPress: () => void; busy?: boolean };
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${action.label}: ${entry.description}`}
      accessibilityState={{ disabled: !!action.busy, busy: !!action.busy }}
      disabled={action.busy}
      onPress={action.onPress}
      style={({ pressed }) => ({
        flexDirection: "row",
        gap: theme.space.xs,
        minHeight: 48,
        borderRadius: theme.radii.pill,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: theme.colors.accent,
        opacity: action.busy ? 0.55 : pressed ? 0.8 : 1,
      })}
    >
      <Ionicons name="checkmark-circle-outline" size={20} color={theme.colors.ink} accessible={false} />
      <Text style={{ fontFamily: theme.fonts.semibold, fontSize: theme.type.body, color: theme.colors.ink }}>
        {action.busy ? "Enviando…" : action.label}
      </Text>
    </Pressable>
  );
}

/**
 * A bill in "Contas": what it is and how much on top, when it is due in a
 * tag below, then the one button to settle it.
 */
export function BillCard({
  entry,
  today,
  onPress,
  action,
}: {
  entry: FinanceEntry;
  today: string;
  onPress: () => void;
  action: { label: string; onPress: () => void; busy?: boolean };
}) {
  const overdue = isOverdue(entry, today);
  const { title, note, meta, origin } = describe(entry);
  return (
    <View style={[ui.card, overdue && { borderColor: theme.colors.danger }]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={entryLabel(entry, today)}
        accessibilityHint="Abre a conta para ver ou mudar"
        onPress={onPress}
        style={({ pressed }) => ({ gap: theme.space.xs, opacity: pressed ? 0.7 : 1 })}
      >
        <View style={[ui.row, { alignItems: "flex-start" }]}>
          <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
            <Text
              style={[ui.text, { color: theme.colors.ink, fontFamily: theme.fonts.semibold }]}
              numberOfLines={2}
            >
              {title}
            </Text>
            {!!note && (
              <Text style={[ui.small, { color: theme.colors.ink }]} numberOfLines={2}>
                {note}
              </Text>
            )}
            {!!meta && <Text style={ui.small}>{meta}</Text>}
            {!!origin && <OriginLine text={origin} />}
          </View>
          <Money
            cents={entry.amountCents}
            style={[ui.text, { color: theme.colors.ink, fontFamily: theme.fonts.bold }]}
          />
          <Ionicons name="chevron-forward" size={20} color={theme.colors.subtle} accessible={false} />
        </View>
        <View
          style={[
            ui.row,
            {
              alignSelf: "flex-start",
              gap: theme.space.xxs,
              paddingHorizontal: theme.space.sm,
              paddingVertical: theme.space.xxs,
              borderRadius: theme.radii.pill,
              backgroundColor: overdue ? theme.colors.dangerSurface : theme.colors.background,
            },
          ]}
        >
          <Ionicons
            name={overdue ? "alert-circle-outline" : "calendar-outline"}
            size={16}
            color={overdue ? theme.colors.danger : theme.colors.ink}
            accessible={false}
          />
          <Text
            style={[
              ui.small,
              { color: overdue ? theme.colors.danger : theme.colors.ink, fontFamily: theme.fonts.semibold },
            ]}
          >
            {dueText(entry, today)}
          </Text>
        </View>
      </Pressable>
      <SettleButton entry={entry} action={action} />
    </View>
  );
}

// ---------------------------------------------------------------- service link

/**
 * What a new income or expense belongs to; "NEW" creates an outside service.
 * "UNSET": nothing chosen yet (both must answer). "NONE" is an expense of no
 * service ("Gasto geral"); "OTHER" ("Outros ganhos") is an income that is not of a service,
 * which still gets its own card in Serviços, named by what was typed.
 */
export type ServiceLink = {
  type: "UNSET" | "NONE" | "OTHER" | "REQUEST" | "JOB";
  requestId: string | null;
  jobId: string | null | "NEW";
  newName: string;
};

export const NO_SERVICE: ServiceLink = { type: "NONE", requestId: null, jobId: null, newName: "" };
export const UNSET_SERVICE: ServiceLink = { ...NO_SERVICE, type: "UNSET" };

/** How many app requests show before "Mostrar mais atendimentos". */
const FIRST_REQUESTS = 6;

/**
 * How an outside service is named on a choice: who it was for first, then
 * what was done ("Dona Maria · Instalação"); just what was done until an
 * income names the client.
 */
export const jobLabel = (job: { name: string; clientName: string | null }) =>
  job.clientName ? `${job.clientName} · ${job.name}` : job.name;

/**
 * "É de qual serviço?": a completed request of the app, or a service done
 * outside it. Both must answer: an expense marks "Gasto geral" when it is of
 * no service; an income marks "Outros ganhos" and writes what it is. An expense picks the outside service from a list
 * or names a new one; an income's outside service is always new, named by
 * what was done and its client, which the form asks for right below.
 */
export function ServicePicker({
  value,
  required = false,
  income = false,
  onChange,
  onRequestPicked,
  error,
}: {
  value: ServiceLink;
  required?: boolean;
  /** An income: "Serviço de fora do app" creates its own service, no list. */
  income?: boolean;
  onChange: (value: ServiceLink) => void;
  /** Lets the form fill in what it can from the chosen request. */
  onRequestPicked?: (request: FinanceLinkableRequest) => void;
  error?: string;
}) {
  return (
    <View style={{ gap: theme.space.sm }}>
      <Choices
        label={required ? "É de qual serviço?" : "É de qual serviço? (opcional)"}
        value={value.type === "UNSET" ? null : value.type}
        options={[
          ...(income ? [] : [{ value: "NONE" as const, label: "Gasto geral (sem serviço)" }]),
          { value: "REQUEST" as const, label: "Atendimento do app", icon: "phone-portrait-outline" as const },
          { value: "JOB" as const, label: "Serviço de fora do app", icon: "briefcase-outline" as const },
          ...(income ? [{ value: "OTHER" as const, label: "Outros ganhos", icon: "create-outline" as const }] : []),
        ]}
        onChange={(type) => {
          if (type !== value.type)
            onChange({ ...NO_SERVICE, type, jobId: income && type === "JOB" ? "NEW" : null });
        }}
        error={value.type === "UNSET" ? error : undefined}
      />
      {value.type === "UNSET" && !error && (
        <Text style={ui.small}>
          {income
            ? "Escolha uma opção. Se o ganho não for de um serviço, como a venda de um material, marque “Outros ganhos” e escreva o que é."
            : "Escolha uma opção. Se o gasto não for de um serviço, como o combustível do mês, marque “Gasto geral”."}
        </Text>
      )}
      {value.type === "OTHER" && (
        <View style={{ gap: theme.space.xs }}>
          <OminiInput
            wrap
            label="O que é esse ganho?"
            placeholder="Ex.: Venda de material"
            value={value.newName}
            maxLength={FINANCE_JOB_NAME_MAX}
            onChangeText={(newName) => onChange({ ...value, newName })}
            error={!!error}
            hint="Ele aparece em Finanças › Serviços com este nome."
          />
          {error && <FieldError message={error} />}
        </View>
      )}
      {value.type === "REQUEST" && (
        <RequestList value={value} onChange={onChange} onPicked={onRequestPicked} error={error} />
      )}
      {value.type === "JOB" && !income && <JobList value={value} onChange={onChange} error={error} />}
    </View>
  );
}

function RequestList({
  value,
  onChange,
  onPicked,
  error,
}: {
  value: ServiceLink;
  onChange: (value: ServiceLink) => void;
  onPicked?: (request: FinanceLinkableRequest) => void;
  error?: string;
}) {
  const api = useFinanceApi();
  const result = useRemote(useCallback(() => api.linkableRequests(), [api]), true);
  const [all, setAll] = useState(false);
  if (!result.data)
    return result.error ? (
      <View style={{ gap: theme.space.xs }}>
        <FieldError message={result.error} />
        <TextButton title="Tentar novamente" icon="refresh" onPress={result.reload} />
      </View>
    ) : (
      <Text style={ui.small}>Carregando atendimentos…</Text>
    );
  const requests = result.data;
  if (requests.length === 0)
    return (
      <Text style={ui.small}>
        Você ainda não tem atendimentos concluídos no app. Se o serviço foi combinado por fora, escolha
        “Serviço de fora do app”.
      </Text>
    );
  const chosen = requests.findIndex((r) => r.id === value.requestId);
  const shown = all || chosen >= FIRST_REQUESTS ? requests : requests.slice(0, FIRST_REQUESTS);
  return (
    <View style={{ gap: theme.space.xs }}>
      <Choices
        label="Qual atendimento?"
        value={value.requestId}
        options={shown.map((r) => ({
          value: r.id,
          label: `${r.title} – ${r.clientName}, ${formatFinanceDate(r.completedOn)}`,
        }))}
        onChange={(id) => {
          onChange({ ...value, requestId: id });
          const request = requests.find((r) => r.id === id);
          if (request) onPicked?.(request);
        }}
        error={error}
      />
      {shown.length < requests.length && (
        <TextButton title="Mostrar mais atendimentos" icon="chevron-down" onPress={() => setAll(true)} />
      )}
    </View>
  );
}

function JobList({
  value,
  onChange,
  error,
}: {
  value: ServiceLink;
  onChange: (value: ServiceLink) => void;
  error?: string;
}) {
  const api = useFinanceApi();
  const result = useRemote(useCallback(() => api.jobs(), [api]), true);
  const jobs = result.data;
  // With no outside service yet, go straight to giving the first one a name.
  useEffect(() => {
    if (jobs && jobs.length === 0 && value.jobId === null) onChange({ ...value, jobId: "NEW" });
  }, [jobs, value, onChange]);
  if (!jobs)
    return result.error ? (
      <View style={{ gap: theme.space.xs }}>
        <FieldError message={result.error} />
        <TextButton title="Tentar novamente" icon="refresh" onPress={result.reload} />
      </View>
    ) : (
      <Text style={ui.small}>Carregando serviços…</Text>
    );
  const creating = value.jobId === "NEW";
  return (
    <View style={{ gap: theme.space.xs }}>
      {jobs.length > 0 && (
        <Choices
          label="Qual serviço?"
          value={value.jobId}
          options={[
            ...jobs.map((job) => ({ value: job.id, label: jobLabel(job) })),
            { value: "NEW", label: "Novo serviço", icon: "add" as const },
          ]}
          onChange={(jobId) => onChange({ ...value, jobId })}
          error={creating ? undefined : error}
        />
      )}
      {creating && (
        <View style={{ gap: theme.space.xs }}>
          <OminiInput
            wrap
            label="Qual serviço você fez?"
            placeholder="Ex.: Instalação de ar-condicionado"
            value={value.newName}
            maxLength={FINANCE_JOB_NAME_MAX}
            onChangeText={(newName) => onChange({ ...value, newName })}
            error={!!error}
            hint="Escreva o que foi feito. O cliente aparece quando você anotar o ganho deste serviço."
          />
          {error && <FieldError message={error} />}
        </View>
      )}
    </View>
  );
}
