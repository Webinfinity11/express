"use client";

import { useStore } from "@/context/StoreContext";
import { useT } from "@/i18n/client";

export function StoreLoading() {
  const { restoreError, retryRestore } = useStore();
  const t = useT();
  return (
    <div className="empty-state" role="status">
      <p>{restoreError ? t("პროდუქტები ვერ ჩაიტვირთა. სცადეთ ხელახლა.") : t("პროდუქტები იტვირთება...")}</p>
      {restoreError && <button className="button secondary compact" onClick={retryRestore}>{t("ხელახლა ცდა")}</button>}
    </div>
  );
}
