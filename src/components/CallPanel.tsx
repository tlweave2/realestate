// Phone numbers for a home's owners and relatives, each with a dial link and one-tap call outcomes.
// Used on the property page and the Call screen.
import { addContact, logCall, saveOwnerResearch, setPhoneStatus } from "@/lib/calls";
import { CALL_OUTCOMES, PHONE_STATUS_LABEL, obituarySearchUrl, peopleSearchUrl } from "@/lib/labels";

type Owner = { id: number; name: string; deceased: boolean | null; skipTraced: boolean; obituaryUrl: string | null };
type Contact = { id: number; ownerId: number; name: string; relation: string; phone: string | null; phoneStatus: string; note: string | null };

const QUICK = ["NO_ANSWER", "VOICEMAIL", "NEEDS_TEXT", "TEXT_SENT", "CALL_BACK", "TALKED", "NOT_INTERESTED", "WRONG_NUMBER", "DNC"] as const;

export default function CallPanel({ propertyId, leadId, city, owners, contacts }: {
  propertyId: number; leadId: number | null; city: string | null; owners: Owner[]; contacts: Contact[];
}) {
  if (!owners.length) return <p className="muted">No owner on file yet, so there's no one to call. Add the owner from an import first.</p>;
  return (
    <>
      {owners.map((o) => {
        const mine = contacts.filter((c) => c.ownerId === o.id);
        return (
          <div key={o.id} className="callowner">
            <p><b>{o.name}</b>{o.deceased ? <span className="badge warn">deceased</span> : null}{o.skipTraced ? <span className="badge">skip traced</span> : null}
              <br /><span className="muted">
                <a href={peopleSearchUrl(o.name, city)} target="_blank" rel="noreferrer">TruePeopleSearch</a>
                {" · "}<a href={obituarySearchUrl(o.name, city)} target="_blank" rel="noreferrer">Search obituaries</a>
                {o.obituaryUrl ? <>{" · "}<a href={o.obituaryUrl} target="_blank" rel="noreferrer">Obituary on file</a></> : null}
              </span></p>

            {mine.length === 0 && <p className="muted">No phone numbers yet. Look the owner up and add numbers below.</p>}
            {mine.map((c) => {
              const dead = c.phoneStatus === "WRONG" || c.phoneStatus === "DNC";
              return (
                <div key={c.id} className={`phone ${dead ? "deadphone" : ""}`}>
                  <div>
                    {c.phone ? <a className="dial" href={`tel:${c.phone.replace(/[^\d+]/g, "")}`}>{c.phone}</a> : <span className="muted">no number</span>}
                    {" "}{c.name}{c.relation !== "owner" ? <span className="badge">{c.relation}</span> : null}
                    <span className={`badge ${c.phoneStatus === "GOOD" ? "good" : dead ? "warn" : ""}`}>{PHONE_STATUS_LABEL[c.phoneStatus]}</span>
                    {c.note ? <span className="muted"> {c.note}</span> : null}
                  </div>
                  {leadId && c.phone && !dead && (
                    <div className="outcomes">
                      {QUICK.map((k) => (
                        <form key={k} action={logCall}>
                          <input type="hidden" name="propertyId" value={propertyId} />
                          <input type="hidden" name="leadId" value={leadId} />
                          <input type="hidden" name="contactId" value={c.id} />
                          <input type="hidden" name="outcome" value={k} />
                          <button className={`small ${k === "TALKED" ? "go" : k === "WRONG_NUMBER" || k === "DNC" ? "stop" : "plain"}`}>{CALL_OUTCOMES[k].label}</button>
                        </form>
                      ))}
                    </div>
                  )}
                  {dead && (
                    <form action={setPhoneStatus} className="outcomes">
                      <input type="hidden" name="propertyId" value={propertyId} />
                      <input type="hidden" name="contactId" value={c.id} />
                      <input type="hidden" name="status" value="UNKNOWN" />
                      <button className="small plain">Undo, try this number again</button>
                    </form>
                  )}
                </div>
              );
            })}

            <details>
              <summary className="muted">Add a phone, relative or heir</summary>
              <form action={addContact} className="inline">
                <input type="hidden" name="propertyId" value={propertyId} />
                <input type="hidden" name="ownerId" value={o.id} />
                <label>Name<input name="name" placeholder={o.name} /></label>
                <label>Who
                  <select name="relation">{["owner", "relative", "heir", "other"].map((r) => <option key={r}>{r}</option>)}</select>
                </label>
                <label>Phone<input name="phone" type="tel" /></label>
                <label>Note<input name="note" placeholder="son, lives in Salinas" /></label>
                <button>Add</button>
              </form>
              <form action={saveOwnerResearch} className="inline">
                <input type="hidden" name="propertyId" value={propertyId} />
                <input type="hidden" name="ownerId" value={o.id} />
                <label style={{ flexDirection: "row", alignItems: "center" }}><input name="skipTraced" type="checkbox" defaultChecked={o.skipTraced} /> Skip traced</label>
                <label style={{ flexDirection: "row", alignItems: "center" }}><input name="deceased" type="checkbox" defaultChecked={!!o.deceased} /> Owner deceased</label>
                <label>Obituary link<input name="obituaryUrl" type="url" defaultValue={o.obituaryUrl ?? ""} /></label>
                <button>Save</button>
              </form>
            </details>
          </div>
        );
      })}
    </>
  );
}
