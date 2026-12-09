import type { Ref } from "react";
import { useContext } from "react";
import { AddMenu, addMenuOptions } from "../../../components/AddMenu";
import type { AssetPlan } from "@retire-plan/engine";
import { useWorkspace } from "../../../store/api";
import { fmtMoney, fmtPercent } from "../../projection/fmt";
import { CollectionEditor } from "../CollectionEditor";
import {
  TextInput,
  TextField,
  SelectField,
  ItemForm,
  ReadOnlyItemCard,
  useAutoApplyForm,
  requiredNumber,
  requiredInteger,
  makeId,
  SetupStepContext,
} from "../fields";

export const ASSET_KIND_LABELS: Record<AssetPlan["kind"], string> = { "primary-home": "Primary home", other: "Other" };
export const assetOptions = addMenuOptions(ASSET_KIND_LABELS);
export interface AssetDraft {
  id: string;
  kind: AssetPlan["kind"];
  name: string;
  value: string;
  appreciationRate: string;
  hasSale: boolean;
  saleAge: string;
  saleCosts: string;
}
export function assetDraft(asset: AssetPlan): AssetDraft {
  return {
    id: asset.id,
    kind: asset.kind,
    name: asset.name ?? "",
    value: String(asset.value),
    appreciationRate: String(asset.appreciationRate * 100),
    hasSale: !!asset.sellEvent,
    saleAge: asset.sellEvent ? String(asset.sellEvent.age) : "",
    saleCosts: asset.sellEvent ? String(asset.sellEvent.costsPct * 100) : "",
  };
}
export function newAssetDraft(kind: AssetPlan["kind"] = "primary-home"): AssetDraft {
  return {
    id: makeId("asset"),
    kind,
    name: "",
    value: "0",
    appreciationRate: "2",
    hasSale: false,
    saleAge: "",
    saleCosts: "5",
  };
}
export function readAssetDraft(draft: AssetDraft): { errors: string[]; item: AssetPlan } {
  const errors: string[] = [];
  // Name is optional: a blank name is simply not stored.
  const value = requiredNumber(draft.value, "Value", errors, 0);
  const appreciationRate = requiredNumber(draft.appreciationRate, "Appreciation rate", errors, -100) / 100;
  const saleAge = draft.hasSale ? requiredInteger(draft.saleAge, "Sale age", errors, 1) : undefined;
  const saleCostsPct = draft.hasSale ? requiredNumber(draft.saleCosts, "Sale costs", errors, 0) : undefined;
  if (saleCostsPct !== undefined && saleCostsPct > 100) errors.push("Sale costs cannot exceed 100%.");
  const saleCosts = saleCostsPct === undefined ? undefined : saleCostsPct / 100;
  // Unchecked: carry an EXPLICIT sellEvent undefined so the plan/updateItem patch
  // merge ({ ...stored, ...patch }) actually removes a previously planned sale —
  // omitting the key would leave the stored sale in place and the checkbox would
  // snap back to checked. (JSON autosave drops undefined; validation and the
  // engine treat it as "no sale".)
  return {
    errors,
    item: {
      id: draft.id,
      kind: draft.kind,
      name: draft.name.trim() === "" ? undefined : draft.name.trim(),
      value,
      appreciationRate,
      ...(saleAge === undefined ? { sellEvent: undefined } : { sellEvent: { age: saleAge, costsPct: saleCosts ?? 0 } }),
    },
  };
}
export function AssetForm({
  asset,
  onApply,
  onRemove,
  onClose,
}: {
  asset: AssetPlan;
  onApply: (item: AssetPlan) => void;
  onRemove: () => void;
  onClose: () => void;
}) {
  const inSetup = useContext(SetupStepContext);
  const { draft, change, errors, hasInvalidEdits } = useAutoApplyForm(asset, assetDraft, readAssetDraft, onApply);
  return (
    <ItemForm
      title={draft.name || ASSET_KIND_LABELS[draft.kind]}
      errors={errors}
      hasInvalidEdits={hasInvalidEdits}
      onRemove={onRemove}
      onClose={onClose}
    >
      <SelectField
        label="Asset kind"
        help="Choose primary home for a principal residence, or other for a different asset."
        value={draft.kind}
        choices={["primary-home", "other"] as const}
        labels={ASSET_KIND_LABELS}
        onChange={(kind) => change({ kind })}
      />
      <TextField label="Name" value={draft.name} onChange={(name) => change({ name })} optional />
      <TextInput
        label="Current value ($)"
        help="Enter today’s market value in CAD."
        value={draft.value}
        min="0"
        onChange={(value) => change({ value })}
      />
      <TextInput
        label="Annual appreciation (%)"
        help="Expected change in value each year. Use a negative rate for depreciation."
        value={draft.appreciationRate}
        onChange={(appreciationRate) => change({ appreciationRate })}
      />
      <label className="plan-check">
        <input
          type="checkbox"
          checked={draft.hasSale}
          onChange={(event) => change({ hasSale: event.currentTarget.checked })}
        />
        Plan a sale event
      </label>
      {inSetup && <p className="plan-help">Leave unchecked to hold this asset throughout the projection.</p>}
      {draft.hasSale && (
        <>
          <TextInput
            label="Sale age"
            help="Your age in the calendar year you expect to sell."
            value={draft.saleAge}
            min="1"
            step="1"
            onChange={(saleAge) => change({ saleAge })}
          />
          <TextInput
            label="Sale costs (%)"
            help="Share of the sale price used for fees and other selling costs."
            value={draft.saleCosts}
            min="0"
            onChange={(saleCosts) => change({ saleCosts })}
          />
        </>
      )}
    </ItemForm>
  );
}

export function AssetSummary({ asset, onEdit }: { asset: AssetPlan; onEdit: () => void }) {
  const kind = ASSET_KIND_LABELS[asset.kind];
  const details: [string, string][] = [["Annual appreciation", fmtPercent(asset.appreciationRate)]];
  details.push([
    "Planned sale",
    asset.sellEvent ? `Age ${asset.sellEvent.age} · ${fmtPercent(asset.sellEvent.costsPct)} costs` : "None",
  ]);
  return (
    <ReadOnlyItemCard
      title={asset.name || kind}
      badge={kind}
      primaryLabel="Current value"
      primaryValue={fmtMoney(asset.value)}
      details={details}
      onEdit={onEdit}
    />
  );
}

export function AssetsEditor({ addRef }: { addRef?: Ref<(draft: AssetDraft) => void> }) {
  const { workspace } = useWorkspace();
  return (
    <CollectionEditor
      section="assets"
      addRef={addRef}
      items={workspace.plan.assets}
      readDraft={readAssetDraft}
      renderHeading={(add) => (
        <div className="section-heading">
          <div>
            <h2>Assets</h2>
            <p>Homes and other assets, including optional sale events.</p>
          </div>
          {!addRef && (
            <AddMenu label="Add asset" options={assetOptions} onSelect={(kind) => add(newAssetDraft(kind))} />
          )}
        </div>
      )}
      renderForm={(item, handlers) => <AssetForm asset={item} {...handlers} />}
      renderSummary={(item, onEdit) => <AssetSummary asset={item} onEdit={onEdit} />}
      empty={<p className="empty-state">No assets yet.</p>}
    />
  );
}
