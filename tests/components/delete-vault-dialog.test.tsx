import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { DeleteVaultRow } from "@/components/delete-vault-dialog";

function renderRow(onDelete = vi.fn<() => Promise<void>>().mockResolvedValue(undefined)) {
  render(<DeleteVaultRow onDelete={onDelete} />);
  fireEvent.click(screen.getByRole("button", { name: "Delete vault" }));
  const dialog = document.querySelector("dialog")!;
  const field = screen.getByLabelText(/to confirm/i);
  const submit = dialog.querySelector<HTMLButtonElement>('button[type="submit"]')!;
  return { onDelete, dialog, field, submit };
}

describe("DeleteVaultRow", () => {
  it("opens a confirmation modal instead of deleting on click", () => {
    const { onDelete, dialog } = renderRow();
    expect(dialog).toHaveAttribute("open");
    expect(onDelete).not.toHaveBeenCalled();
  });

  it("keeps delete disabled until the exact phrase is typed", () => {
    const { field, submit } = renderRow();
    expect(submit).toBeDisabled();
    fireEvent.change(field, { target: { value: "delete this" } });
    expect(submit).toBeDisabled();
    fireEvent.change(field, { target: { value: "Delete This Vault" } });
    expect(submit).toBeDisabled();
    fireEvent.change(field, { target: { value: "delete this vault" } });
    expect(submit).toBeEnabled();
  });

  it("deletes on submit once the phrase matches", async () => {
    const { onDelete, field, submit } = renderRow();
    fireEvent.change(field, { target: { value: "delete this vault" } });
    await act(async () => {
      fireEvent.submit(submit.closest("form")!);
    });
    expect(onDelete).toHaveBeenCalledTimes(1);
  });

  it("does not delete on submit with the wrong phrase", async () => {
    const { onDelete, field, submit } = renderRow();
    fireEvent.change(field, { target: { value: "delete it" } });
    await act(async () => {
      fireEvent.submit(submit.closest("form")!);
    });
    expect(onDelete).not.toHaveBeenCalled();
  });

  it("cancel closes the modal and clears the typed phrase", () => {
    const { dialog, field } = renderRow();
    fireEvent.change(field, { target: { value: "delete this vault" } });
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(dialog).not.toHaveAttribute("open");
    expect(field).toHaveValue("");
  });

  it("re-enables the form when the delete fails", async () => {
    const { field, submit } = renderRow(vi.fn<() => Promise<void>>().mockRejectedValue(new Error("boom")));
    fireEvent.change(field, { target: { value: "delete this vault" } });
    await act(async () => {
      fireEvent.submit(submit.closest("form")!);
    });
    expect(field).toBeEnabled();
    expect(submit).toHaveTextContent("Delete vault");
  });
});
