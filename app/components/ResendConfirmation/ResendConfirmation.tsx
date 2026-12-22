// File location: app/components/ResendConfirmation/ResendConfirmation.tsx

import React, { useEffect, useState } from "react";
import { Alert, StyleSheet, Text, TouchableOpacity } from "react-native";
import { useTheme } from "../../contexts/ThemeContext";
import {
  describeAuthError,
  RESEND_COOLDOWN_SECONDS,
  resendConfirmationEmail,
} from "../../util/authEmail";

// Button that re-sends the signup confirmation email, with a cooldown so
// repeated taps don't use up the project's email limit.
export default function ResendConfirmation({
  email,
  justSent = false,
}: {
  email: string;
  justSent?: boolean; // an email has just gone out, so start on cooldown
}) {
  const { colors } = useTheme();
  const [secondsLeft, setSecondsLeft] = useState(justSent ? RESEND_COOLDOWN_SECONDS : 0);
  const [sending, setSending] = useState(false);

  useEffect(() => {
    if (secondsLeft <= 0) return;
    const timer = setTimeout(() => setSecondsLeft((s) => s - 1), 1000);
    return () => clearTimeout(timer);
  }, [secondsLeft]);

  const handleResend = async () => {
    setSending(true);
    const { error } = await resendConfirmationEmail(email);
    setSending(false);

    if (error) {
      Alert.alert("Couldn't Resend Email", describeAuthError(error));
      return;
    }
    setSecondsLeft(RESEND_COOLDOWN_SECONDS);
    Alert.alert(
      "Email Requested",
      `If ${email} still needs confirming, a new link is on its way. Check your spam folder too.`
    );
  };

  const disabled = sending || secondsLeft > 0;
  const label = sending
    ? "Sending..."
    : secondsLeft > 0
      ? `Resend email in ${secondsLeft}s`
      : "Resend confirmation email";

  return (
    <TouchableOpacity
      onPress={handleResend}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityState={{ disabled }}
    >
      <Text style={[styles.text, { color: disabled ? colors.textSecondary : colors.link }]}>
        {label}
      </Text>
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  text: { fontSize: 16, paddingVertical: 10, textAlign: "center" },
});
