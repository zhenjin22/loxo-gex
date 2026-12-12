"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import {
  createUser,
  updateProfile,
  resetUserPassword,
  saveCard,
  saveExpenseType,
  saveCostCenter,
  saveSetting,
  saveVendor,
} from "@/lib/actions/admin";
import { Button } from "@/components/ui/button";
import { Input, Label, Select } from "@/components/ui/input";
import { Card, CardContent } from "@/components/ui/card";
import { Table, THead, TBody, TR, TH, TD } from "@/components/ui/table";
import { Dialog } from "@/components/ui/dialog";
import { Badge } from "@/components/ui/badge";
import { formatCents, parseAmountToCents, centsToInput, VAT_RATES } from "@/lib/money";
import { cn } from "@/lib/utils";
import { Plus } from "lucide-react";

const TABS = ["Users", "Cards", "Expense types", "Cost centers", "Vendors", "Settings"] as const;

export function AdminClient({
  users,
  cards,
  expenseTypes,
  costCenters,
  settings,
  vendors,
}: {
  users: any[];
  cards: any[];
  expenseTypes: any[];
  costCenters: any[];
  settings: { key: string; value: unknown }[];
  vendors: any[];
}) {
  const router = useRouter();
  const [tab, setTab] = useState<(typeof TABS)[number]>("Users");
  const done = (res: { error?: string }) => {
    if (res.error) alert(res.error);
    else router.refresh();
  };

  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-semibold">Admin</h1>
      <div className="flex gap-1 overflow-x-auto rounded-md bg-muted p-1 text-sm w-fit max-w-full">
        {TABS.map((t) => (
          <button
            key={t}
            onClick={() => setTab(t)}
            className={cn(
              "whitespace-nowrap rounded px-3 py-1.5",
              tab === t ? "bg-background font-medium shadow-sm" : "text-muted-foreground"
            )}
          >
            {t}
          </button>
        ))}
      </div>

      {tab === "Users" && <UsersTab users={users} done={done} />}
      {tab === "Cards" && <CardsTab cards={cards} users={users} done={done} />}
      {tab === "Expense types" && <ExpenseTypesTab types={expenseTypes} done={done} />}
      {tab === "Cost centers" && <CostCentersTab centers={costCenters} done={done} />}
      {tab === "Vendors" && (
        <VendorsTab vendors={vendors} expenseTypes={expenseTypes} costCenters={costCenters} done={done} />
      )}
      {tab === "Settings" && <SettingsTab settings={settings} done={done} />}
    </div>
  );
}

function tempPassword() {
  const s = () => Math.random().toString(36).slice(2, 6);
  return `Loxo-${s()}-${s()}`;
}

function UsersTab({ users, done }: { users: any[]; done: (r: any) => void }) {
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ email: "", password: "", full_name: "", role: "employee" });
  const [busy, setBusy] = useState(false);
  const [resetFor, setResetFor] = useState<any | null>(null);
  const [resetPw, setResetPw] = useState("");
  const [resetDone, setResetDone] = useState(false);
  const [resetError, setResetError] = useState<string | null>(null);

  return (
    <Card>
      <CardContent className="space-y-4 pt-6">
        <Button onClick={() => setOpen(true)}>
          <Plus className="h-4 w-4" /> New user
        </Button>
        <Table>
          <THead>
            <TR>
              <TH>Name</TH>
              <TH>Role</TH>
              <TH>Active</TH>
              <TH>Password</TH>
            </TR>
          </THead>
          <TBody>
            {users.map((u) => (
              <TR key={u.id}>
                <TD className="font-medium">{u.full_name}</TD>
                <TD>
                  <Select
                    className="h-8 w-auto"
                    value={u.role}
                    onChange={(e) => updateProfile(u.id, { role: e.target.value }).then(done)}
                  >
                    <option value="employee">employee</option>
                    <option value="finance">finance</option>
                    <option value="admin">admin</option>
                    <option value="auditor">auditor (read-only)</option>
                  </Select>
                </TD>
                <TD>
                  <input
                    type="checkbox"
                    checked={u.active}
                    onChange={(e) => updateProfile(u.id, { active: e.target.checked }).then(done)}
                  />
                </TD>
                <TD>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      setResetFor(u);
                      setResetPw(tempPassword());
                      setResetDone(false);
                      setResetError(null);
                    }}
                  >
                    Reset
                  </Button>
                </TD>
              </TR>
            ))}
          </TBody>
        </Table>
      </CardContent>
      <Dialog open={open} onClose={() => setOpen(false)} title="New user">
        <div className="space-y-3">
          {(["full_name", "email", "password"] as const).map((f) => (
            <div key={f} className="space-y-1.5">
              <Label className="capitalize">{f.replace("_", " ")}</Label>
              <Input
                type={f === "password" ? "password" : f === "email" ? "email" : "text"}
                value={(form as any)[f]}
                onChange={(e) => setForm({ ...form, [f]: e.target.value })}
              />
            </div>
          ))}
          <div className="space-y-1.5">
            <Label>Role</Label>
            <Select value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })}>
              <option value="employee">employee</option>
              <option value="finance">finance</option>
              <option value="admin">admin</option>
              <option value="auditor">auditor (read-only)</option>
            </Select>
          </div>
          <Button
            className="w-full"
            disabled={busy || !form.email || form.password.length < 8}
            onClick={async () => {
              setBusy(true);
              const res = await createUser(form as any);
              setBusy(false);
              done(res);
              if (!res.error) setOpen(false);
            }}
          >
            {busy ? "Creating…" : "Create user"}
          </Button>
          {form.password.length > 0 && form.password.length < 8 && (
            <p className="text-xs text-muted-foreground">Password: at least 8 characters.</p>
          )}
        </div>
      </Dialog>
      {resetFor && (
        <Dialog
          open
          onClose={() => setResetFor(null)}
          title={`Reset password — ${resetFor.full_name}`}
        >
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label>Temporary password</Label>
              <Input value={resetPw} onChange={(e) => setResetPw(e.target.value)} />
              <p className="text-xs text-muted-foreground">
                Share it with the user privately; they should change it right away under{" "}
                <i>My account</i>.
              </p>
            </div>
            {resetError && <p className="text-sm text-destructive">{resetError}</p>}
            {resetDone ? (
              <p className="text-sm font-medium text-green-700">
                Password set. Copy it now — it will not be shown again.
              </p>
            ) : (
              <Button
                className="w-full"
                disabled={busy || resetPw.length < 8}
                onClick={async () => {
                  setBusy(true);
                  const res = await resetUserPassword(resetFor.id, resetPw);
                  setBusy(false);
                  if (res.error) setResetError(res.error);
                  else setResetDone(true);
                }}
              >
                {busy ? "Setting…" : "Set temporary password"}
              </Button>
            )}
          </div>
        </Dialog>
      )}
    </Card>
  );
}

function CardsTab({ cards, users, done }: { cards: any[]; users: any[]; done: (r: any) => void }) {
  const [editing, setEditing] = useState<any | null>(null);

  return (
    <Card>
      <CardContent className="space-y-4 pt-6">
        <Button onClick={() => setEditing({ label: "", last4: "", holder_id: "", active: true })}>
          <Plus className="h-4 w-4" /> New card
        </Button>
        <Table>
          <THead>
            <TR>
              <TH>Label</TH>
              <TH>Last 4</TH>
              <TH>Holder</TH>
              <TH>Active</TH>
            </TR>
          </THead>
          <TBody>
            {cards.map((c) => (
              <TR key={c.id} className="cursor-pointer" onClick={() => setEditing(c)}>
                <TD className="font-medium">{c.label}</TD>
                <TD>····{c.last4}</TD>
                <TD>{users.find((u) => u.id === c.holder_id)?.full_name ?? "—"}</TD>
                <TD>{c.active ? <Badge variant="green">active</Badge> : <Badge variant="grey">off</Badge>}</TD>
              </TR>
            ))}
          </TBody>
        </Table>
      </CardContent>
      {editing && (
        <Dialog open onClose={() => setEditing(null)} title={editing.id ? "Edit card" : "New card"}>
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label>Label</Label>
              <Input value={editing.label} onChange={(e) => setEditing({ ...editing, label: e.target.value })} />
            </div>
            <div className="space-y-1.5">
              <Label>Last 4 digits</Label>
              <Input
                maxLength={4}
                inputMode="numeric"
                value={editing.last4}
                onChange={(e) => setEditing({ ...editing, last4: e.target.value.replace(/\D/g, "") })}
              />
            </div>
            <div className="space-y-1.5">
              <Label>Holder</Label>
              <Select
                value={editing.holder_id ?? ""}
                onChange={(e) => setEditing({ ...editing, holder_id: e.target.value })}
              >
                <option value="">—</option>
                {users.filter((u) => u.active).map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.full_name}
                  </option>
                ))}
              </Select>
            </div>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={editing.active}
                onChange={(e) => setEditing({ ...editing, active: e.target.checked })}
              />
              Active
            </label>
            <Button
              className="w-full"
              disabled={!editing.label || editing.last4.length !== 4}
              onClick={async () => {
                const res = await saveCard({
                  id: editing.id,
                  label: editing.label,
                  last4: editing.last4,
                  holder_id: editing.holder_id || null,
                  active: editing.active,
                });
                done(res);
                if (!res.error) setEditing(null);
              }}
            >
              Save
            </Button>
          </div>
        </Dialog>
      )}
    </Card>
  );
}

function ExpenseTypesTab({ types, done }: { types: any[]; done: (r: any) => void }) {
  const [editing, setEditing] = useState<any | null>(null);

  return (
    <Card>
      <CardContent className="space-y-4 pt-6">
        <Button
          onClick={() =>
            setEditing({ name: "", account_code: "", vat_default: 8.1, module: "both", active: true })
          }
        >
          <Plus className="h-4 w-4" /> New expense type
        </Button>
        <Table>
          <THead>
            <TR>
              <TH>Name</TH>
              <TH>Account code</TH>
              <TH>VAT default</TH>
              <TH>Module</TH>
              <TH>Active</TH>
            </TR>
          </THead>
          <TBody>
            {types.map((t) => (
              <TR key={t.id} className="cursor-pointer" onClick={() => setEditing(t)}>
                <TD className="font-medium">{t.name}</TD>
                <TD className="font-mono">{t.account_code}</TD>
                <TD>{t.vat_default}%</TD>
                <TD>{t.module}</TD>
                <TD>{t.active ? <Badge variant="green">active</Badge> : <Badge variant="grey">off</Badge>}</TD>
              </TR>
            ))}
          </TBody>
        </Table>
      </CardContent>
      {editing && (
        <Dialog open onClose={() => setEditing(null)} title={editing.id ? "Edit expense type" : "New expense type"}>
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label>Name</Label>
              <Input value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label>Account code</Label>
                <Input
                  value={editing.account_code}
                  onChange={(e) => setEditing({ ...editing, account_code: e.target.value })}
                  placeholder="6570"
                />
              </div>
              <div className="space-y-1.5">
                <Label>VAT default</Label>
                <Select
                  value={String(editing.vat_default)}
                  onChange={(e) => setEditing({ ...editing, vat_default: Number(e.target.value) })}
                >
                  {VAT_RATES.map((r) => (
                    <option key={r.value} value={r.value}>
                      {r.label}
                    </option>
                  ))}
                </Select>
              </div>
            </div>
            <div className="space-y-1.5">
              <Label>Module</Label>
              <Select
                value={editing.module}
                onChange={(e) => setEditing({ ...editing, module: e.target.value })}
              >
                <option value="both">both</option>
                <option value="purchase">purchase</option>
                <option value="card">card</option>
              </Select>
            </div>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={editing.active}
                onChange={(e) => setEditing({ ...editing, active: e.target.checked })}
              />
              Active
            </label>
            <Button
              className="w-full"
              disabled={!editing.name || !editing.account_code}
              onClick={async () => {
                const res = await saveExpenseType({
                  id: editing.id,
                  name: editing.name,
                  account_code: editing.account_code,
                  vat_default: editing.vat_default,
                  module: editing.module,
                  active: editing.active,
                });
                done(res);
                if (!res.error) setEditing(null);
              }}
            >
              Save
            </Button>
          </div>
        </Dialog>
      )}
    </Card>
  );
}

function CostCentersTab({ centers, done }: { centers: any[]; done: (r: any) => void }) {
  const [editing, setEditing] = useState<any | null>(null);

  return (
    <Card>
      <CardContent className="space-y-4 pt-6">
        <Button onClick={() => setEditing({ code: "", name: "", active: true })}>
          <Plus className="h-4 w-4" /> New cost center
        </Button>
        <Table>
          <THead>
            <TR>
              <TH>Code</TH>
              <TH>Name</TH>
              <TH>Active</TH>
            </TR>
          </THead>
          <TBody>
            {centers.map((c) => (
              <TR key={c.id} className="cursor-pointer" onClick={() => setEditing(c)}>
                <TD className="font-mono">{c.code}</TD>
                <TD className="font-medium">{c.name}</TD>
                <TD>{c.active ? <Badge variant="green">active</Badge> : <Badge variant="grey">off</Badge>}</TD>
              </TR>
            ))}
          </TBody>
        </Table>
      </CardContent>
      {editing && (
        <Dialog open onClose={() => setEditing(null)} title={editing.id ? "Edit cost center" : "New cost center"}>
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label>Code</Label>
                <Input value={editing.code} onChange={(e) => setEditing({ ...editing, code: e.target.value })} />
              </div>
              <div className="space-y-1.5">
                <Label>Name</Label>
                <Input value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} />
              </div>
            </div>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={editing.active}
                onChange={(e) => setEditing({ ...editing, active: e.target.checked })}
              />
              Active
            </label>
            <Button
              className="w-full"
              disabled={!editing.code || !editing.name}
              onClick={async () => {
                const res = await saveCostCenter({
                  id: editing.id,
                  code: editing.code,
                  name: editing.name,
                  active: editing.active,
                });
                done(res);
                if (!res.error) setEditing(null);
              }}
            >
              Save
            </Button>
          </div>
        </Dialog>
      )}
    </Card>
  );
}

function VendorsTab({
  vendors,
  expenseTypes,
  costCenters,
  done,
}: {
  vendors: any[];
  expenseTypes: any[];
  costCenters: any[];
  done: (r: any) => void;
}) {
  const [editing, setEditing] = useState<any | null>(null);

  return (
    <Card>
      <CardContent className="space-y-4 pt-6">
        <p className="text-sm text-muted-foreground">
          Vendors are learned automatically from purchases and power the autocomplete on the New
          Purchase form. Edit here to fix names, payment details or defaults; deactivate to hide
          from suggestions.
        </p>
        <Table>
          <THead>
            <TR>
              <TH>Name</TH>
              <TH className="hidden sm:table-cell">Payment</TH>
              <TH className="hidden md:table-cell">Default type</TH>
              <TH>VAT</TH>
              <TH>Active</TH>
            </TR>
          </THead>
          <TBody>
            {vendors.map((v) => (
              <TR key={v.id} className="cursor-pointer" onClick={() => setEditing(v)}>
                <TD className="font-medium">{v.name}</TD>
                <TD className="hidden sm:table-cell text-muted-foreground">
                  {v.payment_qr_reference ? "QR ref" : v.payment_iban ? "IBAN" : "—"}
                </TD>
                <TD className="hidden md:table-cell text-muted-foreground">
                  {expenseTypes.find((t) => t.id === v.default_expense_type_id)?.name ?? "—"}
                </TD>
                <TD>{v.vat_default != null ? `${v.vat_default}%` : "—"}</TD>
                <TD>{v.active ? <Badge variant="green">active</Badge> : <Badge variant="grey">off</Badge>}</TD>
              </TR>
            ))}
            {vendors.length === 0 && (
              <TR>
                <TD colSpan={5} className="py-6 text-center text-muted-foreground">
                  No vendors yet — they appear automatically after the first purchases.
                </TD>
              </TR>
            )}
          </TBody>
        </Table>
      </CardContent>
      {editing && (
        <Dialog open onClose={() => setEditing(null)} title="Edit vendor">
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label>Name</Label>
              <Input value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} />
            </div>
            <div className="space-y-1.5">
              <Label>IBAN</Label>
              <Input
                value={editing.payment_iban ?? ""}
                onChange={(e) => setEditing({ ...editing, payment_iban: e.target.value })}
              />
            </div>
            <div className="space-y-1.5">
              <Label>QR reference</Label>
              <Input
                value={editing.payment_qr_reference ?? ""}
                onChange={(e) => setEditing({ ...editing, payment_qr_reference: e.target.value })}
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label>Default expense type</Label>
                <Select
                  value={editing.default_expense_type_id ?? ""}
                  onChange={(e) => setEditing({ ...editing, default_expense_type_id: e.target.value || null })}
                >
                  <option value="">—</option>
                  {expenseTypes.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label>Default cost center</Label>
                <Select
                  value={editing.default_cost_center_id ?? ""}
                  onChange={(e) => setEditing({ ...editing, default_cost_center_id: e.target.value || null })}
                >
                  <option value="">—</option>
                  {costCenters.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </Select>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label>Default VAT</Label>
                <Select
                  value={editing.vat_default != null ? String(editing.vat_default) : ""}
                  onChange={(e) =>
                    setEditing({ ...editing, vat_default: e.target.value === "" ? null : Number(e.target.value) })
                  }
                >
                  <option value="">—</option>
                  {VAT_RATES.map((r) => (
                    <option key={r.value} value={r.value}>
                      {r.label}
                    </option>
                  ))}
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label>Currency</Label>
                <Select
                  value={editing.currency ?? "CHF"}
                  onChange={(e) => setEditing({ ...editing, currency: e.target.value })}
                >
                  <option value="CHF">CHF</option>
                  <option value="EUR">EUR</option>
                </Select>
              </div>
            </div>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={editing.active}
                onChange={(e) => setEditing({ ...editing, active: e.target.checked })}
              />
              Active (shown in autocomplete)
            </label>
            <Button
              className="w-full"
              disabled={!editing.name}
              onClick={async () => {
                const res = await saveVendor({
                  id: editing.id,
                  name: editing.name.trim(),
                  payment_iban: editing.payment_iban?.trim() || null,
                  payment_qr_reference: editing.payment_qr_reference?.trim() || null,
                  default_expense_type_id: editing.default_expense_type_id || null,
                  default_cost_center_id: editing.default_cost_center_id || null,
                  vat_default: editing.vat_default,
                  currency: editing.currency ?? "CHF",
                  active: editing.active,
                });
                done(res);
                if (!res.error) setEditing(null);
              }}
            >
              Save
            </Button>
          </div>
        </Dialog>
      )}
    </Card>
  );
}

function SettingsTab({
  settings,
  done,
}: {
  settings: { key: string; value: unknown }[];
  done: (r: any) => void;
}) {
  const read = (key: string, fallback: number) =>
    Number(settings.find((s) => s.key === key)?.value ?? fallback);

  const currentAsset = read("asset_cap_threshold_cents", 100000);
  const currentThreshold = read("reimbursement_approval_threshold_cents", 20000);
  const currentMileage = read("mileage_rate_cents_per_km", 70);

  const [asset, setAsset] = useState(centsToInput(currentAsset));
  const [threshold, setThreshold] = useState(centsToInput(currentThreshold));
  const [mileage, setMileage] = useState(centsToInput(currentMileage));
  const [busy, setBusy] = useState(false);

  const valid =
    parseAmountToCents(asset) != null &&
    parseAmountToCents(threshold) != null &&
    parseAmountToCents(mileage) != null;

  return (
    <Card>
      <CardContent className="space-y-4 pt-6">
        <div className="max-w-sm space-y-1.5">
          <Label>Asset capitalization threshold (CHF)</Label>
          <Input inputMode="decimal" value={asset} onChange={(e) => setAsset(e.target.value)} />
          <p className="text-xs text-muted-foreground">
            Asset purchases at or above this gross amount require a description and useful life,
            and appear in the fixed-asset register. Currently {formatCents(currentAsset, "CHF")}.
          </p>
        </div>
        <div className="max-w-sm space-y-1.5">
          <Label>Reimbursement approval threshold (CHF)</Label>
          <Input
            inputMode="decimal"
            value={threshold}
            onChange={(e) => setThreshold(e.target.value)}
          />
          <p className="text-xs text-muted-foreground">
            Expense claims at or above this total need an explicit approval click — by someone other
            than the claimant — before they can be paid. Currently{" "}
            {formatCents(currentThreshold, "CHF")}.
          </p>
        </div>
        <div className="max-w-sm space-y-1.5">
          <Label>Private-car mileage rate (CHF per km)</Label>
          <Input inputMode="decimal" value={mileage} onChange={(e) => setMileage(e.target.value)} />
          <p className="text-xs text-muted-foreground">
            Applied to new mileage lines; existing lines keep the rate they were entered with.
            Currently {formatCents(currentMileage, "CHF")}/km.
          </p>
        </div>
        <Button
          disabled={busy || !valid}
          onClick={async () => {
            setBusy(true);
            for (const [key, val] of [
              ["asset_cap_threshold_cents", asset],
              ["reimbursement_approval_threshold_cents", threshold],
              ["mileage_rate_cents_per_km", mileage],
            ] as const) {
              const res = await saveSetting(key, parseAmountToCents(val));
              if (res.error) {
                setBusy(false);
                return done(res);
              }
            }
            setBusy(false);
            done({});
          }}
        >
          {busy ? "Saving…" : "Save settings"}
        </Button>
      </CardContent>
    </Card>
  );
}
