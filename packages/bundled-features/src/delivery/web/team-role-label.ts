import { useTranslation } from "@cosmicdrift/kumiko-renderer";

// The tenant feature names its standard roles; a role an app made up shows as it is spelled.
export function useRoleLabel(): (role: string) => string {
  const t = useTranslation();
  return (role) => {
    const key = `tenant:entity:__action-form__:field:role:option:${role}`;
    const text = t(key);
    return text === key ? role : text;
  };
}
