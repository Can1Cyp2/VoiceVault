// File location: app/screens/LoginScreen/LoginModal.tsx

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
  isEmailNotConfirmedError,
  isValidEmail,
  normalizeEmail,
} from "../../util/authEmail";

export default function LoginModal({ onClose }: { onClose: () => void }) {
  const { colors } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  // Address that failed to log in because it hasn't been confirmed yet
  const [unconfirmedEmail, setUnconfirmedEmail] = useState<string | null>(null);

  // Function to handle login
  const handleLogin = async () => {
    const address = normalizeEmail(email);
    // Without a password, supabase-js v1 would email a magic link instead of logging in
    if (!address || !password) {
      Alert.alert("Login Failed", "Please enter your email and password.");
      return;
    }

    setUnconfirmedEmail(null);
    try {
      // Step 1: Attempt login
      const { error } = await supabase.auth.signIn({ email: address, password });

      if (isEmailNotConfirmedError(error)) {
        setUnconfirmedEmail(address);
        return;
      }

      if (error) {
        Alert.alert("Login Failed", describeAuthError(error));
        return;
      }

      // Step 2: Check user metadata for "deleted" status
      // (if it does contain DELETE this means the user recently set the account to delete, and this prevents users from spamming signup/delete)
      // (the user must wait before creating a new account with the same email)
      const user = supabase.auth.user();

      if (user?.user_metadata?.deleted) {
        Alert.alert(
          "Login Failed",
          "This account has been deleted. Contact support if this is a mistake voicevaultcontact@gmail.com"
        );
        await supabase.auth.signOut(); // Log out the user immediately
        return;
      }

      // if login is successful and user is not deleted:
      onClose(); // Close the modal after successful login
    } catch (err) {
      console.error("Login Error:", err);
      Alert.alert("An error occurred. Please try again.");
    }
  };

  // Function to handle forgot password
  const handleForgotPassword = async () => {
    const address = normalizeEmail(email);
    if (!isValidEmail(address)) {
      Alert.alert("Email Required", "Please enter a valid email address first.");
      return;
    }

    try {
      const { error } = await supabase.auth.api.resetPasswordForEmail(address);

      if (error) {
        Alert.alert("Error", describeAuthError(error));
      } else {
        Alert.alert(
          "Password Reset Email Sent",
          "Please check your inbox for password reset instructions."
        );
      }
    } catch (err) {
      console.error("Password Reset Error:", err);
      Alert.alert("Error", "An unexpected error occurred. Please try again.");
    }
  };

  return (
    <View style={styles.overlay}>
      <View style={styles.modal}>
        <Text style={styles.title}>Login</Text>
        <TextInput
          style={styles.input}
          placeholder="Email"
          placeholderTextColor={colors.textPlaceholder}
          value={email}
          onChangeText={(text) => {
            setEmail(text);
            setUnconfirmedEmail(null);
          }}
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
        {unconfirmedEmail && (
          <View style={styles.notice}>
            <Text style={styles.noticeText}>
              {unconfirmedEmail} hasn't been confirmed yet. Open the link in your confirmation
              email, then log in. If it's missing or expired, request a new one.
            </Text>
            <ResendConfirmation email={unconfirmedEmail} />
          </View>
        )}
        <TouchableOpacity style={styles.button} onPress={handleLogin}>
          <Text style={styles.buttonText}>Login</Text>
        </TouchableOpacity>
        {/* Forgot Password */}
        <TouchableOpacity onPress={handleForgotPassword}>
          <Text style={styles.forgotPasswordText}>Forgot Password?</Text>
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
    color: colors.textPrimary,
    backgroundColor: colors.inputBackground,
  },
  button: {
    backgroundColor: colors.primary,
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
  notice: {
    width: "100%",
    marginBottom: 10,
  },
  noticeText: {
    color: colors.textPrimary,
    fontSize: 14,
    textAlign: "center",
  },
  forgotPasswordText: {
    color: colors.link,
    fontSize: 14,
    marginBottom: 10,
    textDecorationLine: "underline",
  },
  cancelText: {
    color: colors.link,
    fontSize: 16,
    marginTop: 10,
  },
});


