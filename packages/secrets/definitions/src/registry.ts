import { makeSecretProviderDefinitionRegistry } from "@deckcode/secret-provider-core/shared/definition";
import * as OnePassword from "@deckcode/secret-provider-onepassword/shared/definition";

export const builtInSecretProviderDefinitions = makeSecretProviderDefinitionRegistry([
  OnePassword.definition,
]);
