import { visitEstimateSettings } from '@/lib/visit-pricing';

export default function QuotedTravelMinutesField({ required = false }: { required?: boolean }) {
  return <label className="block min-w-0">
    Estimated drive to customer (minutes)
    <input name="quotedTravel" type="number" min={0} max={visitEstimateSettings.maxTravelMinutes} step={1}
      inputMode="numeric" required={required} className="block min-h-11 w-full min-w-0 rounded border p-2" />
    <span>Enter the drive to this customer to include its cost in their estimate. Don’t include the break.</span>
  </label>;
}
