import { Icon } from "@getpaseo/plugin/client/ui";
import { Text } from "react-native";
import type { AccountView } from "../shared/usage";
import { brandOf } from "./brands";
import type { Themed } from "./ui";

/**
 * Which vendor, at a glance: its logo. `named` writes out a vendor that has no logo, for places
 * without the vendor's name nearby.
 */
export function AccountMark({
  theme,
  account,
  size = 14,
  named = false,
}: Themed & { account: Pick<AccountView, "vendor">; size?: number; named?: boolean }) {
  const brand = brandOf(account.vendor, theme);
  if (named && !brand.logo) {
    return <Text style={{ color: theme.colors.foreground, fontSize: size - 1, fontWeight: "600" }}>{account.vendor}</Text>;
  }
  return <Icon icon={brand.icon} size={size} color={brand.color} />;
}
