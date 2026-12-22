// The sign-up form must not send anything until the user has checked their address.

const mockSignUp = jest.fn();
jest.mock("../../app/util/supabase", () => ({
  SUPABASE_URL: "https://project.test",
  SUPABASE_ANON_KEY: "anon",
  supabase: { auth: { signUp: (...args: unknown[]) => mockSignUp(...args) } },
}));
jest.mock("../../app/contexts/ThemeContext", () => ({ useTheme: () => ({ colors: {} }) }));

import React from "react";
import { Alert, Text, TextInput, TouchableOpacity } from "react-native";
import SignupModal from "../../app/screens/SignupScreen/SignupModal";

const { act, create } = require("react-test-renderer");

let screen: any;

const shows = (text: string) =>
  screen.root.findAllByType(Text).some((node: any) => node.props.children === text);

const tap = (label: string) =>
  act(async () => {
    screen.root
      .findAllByType(TouchableOpacity)
      .find((b: any) => b.findAllByType(Text).some((t: any) => t.props.children === label))
      .props.onPress();
  });

const fillAndSubmit = async (email: string) => {
  const [emailInput, password, confirm] = screen.root.findAllByType(TextInput);
  await act(async () => {
    emailInput.props.onChangeText(email);
    password.props.onChangeText("test-password");
    confirm.props.onChangeText("test-password");
  });
  await tap("Sign Up");
};

beforeEach(async () => {
  mockSignUp.mockReset().mockResolvedValue({ session: null, error: null });
  jest.spyOn(Alert, "alert").mockImplementation(() => {});
  await act(async () => {
    screen = create(React.createElement(SignupModal, { onClose: jest.fn() }));
  });
});

afterEach(async () => {
  await act(async () => screen.unmount());
  jest.restoreAllMocks();
});

describe("SignupModal email check", () => {
  it("shows the address and sends only after it is confirmed", async () => {
    await fillAndSubmit(" Singer@Example.com ");
    expect(shows("Is this email right?")).toBe(true);
    expect(shows("singer@example.com")).toBe(true);
    expect(mockSignUp).not.toHaveBeenCalled();

    await tap("Yes, send it");
    expect(mockSignUp).toHaveBeenCalledTimes(1);
    expect(mockSignUp.mock.calls[0][0].email).toBe("singer@example.com");
    expect(shows("Check Your Email")).toBe(true);
  });

  it("goes back to the filled-in form on Edit without sending", async () => {
    await fillAndSubmit("singer@example.com");
    await tap("Edit");
    expect(screen.root.findAllByType(TextInput)[0].props.value).toBe("singer@example.com");
    expect(mockSignUp).not.toHaveBeenCalled();
  });

  it("still asks after a suggested correction is used", async () => {
    await fillAndSubmit("singer@gmial.com");
    const buttons = (Alert.alert as jest.Mock).mock.calls[0][2];
    await act(async () => buttons.find((b: any) => b.text === "Use suggestion").onPress());
    expect(shows("singer@gmail.com")).toBe(true);
    expect(mockSignUp).not.toHaveBeenCalled();
  });

  it("returns to the form when sign-up fails", async () => {
    mockSignUp.mockResolvedValue({ session: null, error: { message: "Nope" } });
    await fillAndSubmit("singer@example.com");
    await tap("Yes, send it");
    expect(Alert.alert).toHaveBeenCalledWith("Signup Failed", "Nope");
    expect(screen.root.findAllByType(TextInput)).toHaveLength(3);
  });
});
