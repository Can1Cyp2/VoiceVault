// File location: app/screens/SignupScreen/SignupModal.tsx

import React, { useState, useMemo } from "react";
import {
  View,
  Text,
  TextInput,
  StyleSheet,
  TouchableOpacity,
  Alert,
} from "react-native";
import { supabase } from "../../util/supabase";
import { useTheme } from "../../contexts/ThemeContext";
import ResendConfirmation from "../../components/ResendConfirmation/ResendConfirmation";
import {
  describeAuthError,
  isValidEmail,
  normalizeEmail,
  suggestEmailCorrection,
} from "../../util/authEmail";

// This component renders a modal for user signup with email and password fields:
// handles user input, validates the password confirmation, and communicates with Supabase for account creation.
export default function SignupModal({ onClose }: { onClose: () => void }) {
  const { colors } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");

  const [submitting, setSubmitting] = useState(false);
  // Address waiting for the user to check it, before anything is sent
  const [reviewing, setReviewing] = useState<string | null>(null);
  // Set once an account is created and a confirmation email has been requested
  const [sentTo, setSentTo] = useState<string | null>(null);

  // Creates the account, then shows the "check your email" step.
  const submitSignup = async (address: string) => {
    setSubmitting(true);
    try {
      const { session, error } = await supabase.auth.signUp({
        email: address,
        password,
      });

      if (error) {
        Alert.alert("Signup Failed", describeAuthError(error));
        return;
      }

      if (session) {
        onClose(); // Email confirmation is switched off, so they're already logged in
        return;
      }

      setSentTo(address);
    } catch (err) {
      console.error("Signup Error:", err);
      Alert.alert("Error", "An error occurred. Please try again.");
    } finally {
      setSubmitting(false);
      setReviewing(null);
    }
  };

  // Checks the form before anything is emailed: a mistyped address means the
  // user never gets their link, and the email bounces.
  const handleSignup = () => {
    const address = normalizeEmail(email);

    if (!isValidEmail(address)) {
      Alert.alert("Check Your Email", "Please enter a valid email address.");
      return;
    }
    if (!password) {
      Alert.alert("Password Required", "Please enter a password.");
      return;
    }
    if (password !== confirmPassword) {
      Alert.alert("Error", "Passwords do not match.");
      return;
    }

    const suggestion = suggestEmailCorrection(address);
    if (suggestion) {
      Alert.alert("Check Your Email", `You entered ${address}. Did you mean ${suggestion}?`, [
        { text: "Edit", style: "cancel" },
        { text: "Keep mine", onPress: () => setReviewing(address) },
        {
          text: "Use suggestion",
          onPress: () => {
            setEmail(suggestion);
            setReviewing(suggestion);
          },
        },
      ]);
      return;
    }

    setReviewing(address);
  };

  if (sentTo) {
    return (
      <View style={styles.overlay}>
        <View style={styles.modal}>
          <Text style={styles.title}>Check Your Email</Text>
          <Text style={styles.message}>
            To confirm your account, open the link we sent to:
          </Text>
          <Text style={[styles.message, styles.address]}>{sentTo}</Text>
          <Text style={styles.message}>
            Then come back and log in. If it doesn't arrive, check your spam folder. Already have
            an account with this email? Just log in.
          </Text>
          <TouchableOpacity style={styles.button} onPress={onClose}>
            <Text style={styles.buttonText}>Done</Text>
          </TouchableOpacity>
          <ResendConfirmation email={sentTo} justSent />
          <TouchableOpacity onPress={() => setSentTo(null)}>
            <Text style={styles.cancelText}>Wrong email? Change it</Text>
          </TouchableOpacity>
        </View>
      </View>
    );
  }

  // Typos before the @ can't be detected, so ask the user to look.
  if (reviewing) {
    return (
      <View style={styles.overlay}>
        <View style={styles.modal}>
          <Text style={styles.title}>Is this email right?</Text>
          <Text style={[styles.message, styles.reviewAddress]}>{reviewing}</Text>
          <Text style={styles.message}>
            Check every letter and number. You'll need to open a link we send there.
          </Text>
          <TouchableOpacity
            style={styles.button}
            onPress={() => submitSignup(reviewing)}
            disabled={submitting}
            accessibilityRole="button"
          >
            <Text style={styles.buttonText}>{submitting ? "Signing Up..." : "Yes, send it"}</Text>
          </TouchableOpacity>
          <TouchableOpacity
            onPress={() => setReviewing(null)}
            disabled={submitting}
            accessibilityRole="button"
          >
            <Text style={styles.cancelText}>Edit</Text>
          </TouchableOpacity>
        </View>
      </View>
    );
  }

  return (
    <View style={styles.overlay}>
      <View style={styles.modal}>
        <Text style={styles.title}>Sign Up</Text>
        <TextInput
          style={styles.input}
          placeholder="Email"
          placeholderTextColor={colors.textPlaceholder}
          value={email}
          onChangeText={setEmail}
          keyboardType="email-address"
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete="email"
        />
        <TextInput
          style={styles.input}
          placeholder="Password"
          placeholderTextColor={colors.textPlaceholder}
          value={password}
          onChangeText={setPassword}
          secureTextEntry
        />
        <TextInput
          style={styles.input}
          placeholder="Confirm Password"
          placeholderTextColor={colors.textPlaceholder}
          value={confirmPassword}
          onChangeText={setConfirmPassword}
          secureTextEntry
        />
        <TouchableOpacity style={styles.button} onPress={handleSignup} disabled={submitting}>
          <Text style={styles.buttonText}>{submitting ? "Signing Up..." : "Sign Up"}</Text>
        </TouchableOpacity>
        <TouchableOpacity onPress={onClose}>
          <Text style={styles.cancelText}>Cancel</Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}

const createStyles = (colors: typeof import('../../styles/theme').LightColors) => StyleSheet.create({
  overlay: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
    backgroundColor: colors.overlay,
  },
  modal: {
    width: "80%",
    padding: 20,
    backgroundColor: colors.backgroundCard,
    borderRadius: 10,
    alignItems: "center",
  },
  title: {
    fontSize: 24,
    fontWeight: "bold",
    marginBottom: 20,
    color: colors.textPrimary,
  },
  input: {
    width: "100%",
    padding: 10,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 5,
    marginBottom: 15,
    backgroundColor: colors.inputBackground,
    color: colors.textPrimary,
  },
  button: {
    backgroundColor: colors.secondary,
    paddingVertical: 10,
    paddingHorizontal: 20,
    borderRadius: 5,
    marginBottom: 10,
  },
  buttonText: {
    color: colors.buttonText,
    fontWeight: "bold",
    fontSize: 16,
  },
  message: {
    color: colors.textPrimary,
    fontSize: 16,
    textAlign: "center",
    marginBottom: 15,
  },
  address: {
    fontWeight: "bold",
  },
  reviewAddress: {
    fontSize: 22,
    fontWeight: "bold",
  },
  cancelText: {
    color: colors.primary,
    fontSize: 16,
    marginTop: 10,
  },
});
