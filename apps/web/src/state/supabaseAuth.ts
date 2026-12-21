import {
  createAtomCommandScheduler,
  createEnvironmentRpcCommand,
  createEnvironmentRpcQueryAtomFamily,
} from "@deckcode/client-runtime/state/runtime";
import { WS_METHODS } from "@deckcode/contracts";
import * as Effect from "effect/Effect";

import { connectionAtomRuntime } from "../connection/runtime";
import { customizeAtoms } from "./customize";

const commandScheduler = createAtomCommandScheduler();

const sessionQuery = createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
  label: "supabaseAuth:getSession",
  tag: WS_METHODS.supabaseAuthGetSession,
});

export const supabaseAuthAtoms = {
  session: sessionQuery,

  signInPassword: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "supabaseAuth:signInPassword",
    tag: WS_METHODS.supabaseAuthSignInPassword,
    scheduler: commandScheduler,
    onSettled: (target, registry) =>
      Effect.sync(() => {
        registry.refresh(sessionQuery({ environmentId: target.environmentId, input: {} }));
        registry.refresh(
          customizeAtoms.connectorsList({ environmentId: target.environmentId, input: {} }),
        );
      }),
  }),

  signUp: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "supabaseAuth:signUp",
    tag: WS_METHODS.supabaseAuthSignUp,
    scheduler: commandScheduler,
    onSettled: (target, registry) =>
      Effect.sync(() => {
        registry.refresh(sessionQuery({ environmentId: target.environmentId, input: {} }));
        registry.refresh(
          customizeAtoms.connectorsList({ environmentId: target.environmentId, input: {} }),
        );
      }),
  }),

  sendEmailOtp: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "supabaseAuth:sendEmailOtp",
    tag: WS_METHODS.supabaseAuthSendEmailOtp,
    scheduler: commandScheduler,
  }),

  verifyEmailOtp: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "supabaseAuth:verifyEmailOtp",
    tag: WS_METHODS.supabaseAuthVerifyEmailOtp,
    scheduler: commandScheduler,
    onSettled: (target, registry) =>
      Effect.sync(() => {
        registry.refresh(sessionQuery({ environmentId: target.environmentId, input: {} }));
        registry.refresh(
          customizeAtoms.connectorsList({ environmentId: target.environmentId, input: {} }),
        );
      }),
  }),

  setPassword: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "supabaseAuth:setPassword",
    tag: WS_METHODS.supabaseAuthSetPassword,
    scheduler: commandScheduler,
    onSettled: (target, registry) =>
      Effect.sync(() => {
        registry.refresh(sessionQuery({ environmentId: target.environmentId, input: {} }));
      }),
  }),

  startGoogleOAuth: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "supabaseAuth:startGoogleOAuth",
    tag: WS_METHODS.supabaseAuthStartGoogleOAuth,
    scheduler: commandScheduler,
  }),

  signOut: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "supabaseAuth:signOut",
    tag: WS_METHODS.supabaseAuthSignOut,
    scheduler: commandScheduler,
    onSettled: (target, registry) =>
      Effect.sync(() => {
        registry.refresh(sessionQuery({ environmentId: target.environmentId, input: {} }));
        registry.refresh(
          customizeAtoms.connectorsList({ environmentId: target.environmentId, input: {} }),
        );
      }),
  }),

  saveOnboarding: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "supabaseAuth:saveOnboarding",
    tag: WS_METHODS.supabaseAuthSaveOnboarding,
    scheduler: commandScheduler,
    onSettled: (target, registry) =>
      Effect.sync(() => {
        registry.refresh(sessionQuery({ environmentId: target.environmentId, input: {} }));
      }),
  }),
};
