import { jobControlSchema,jobListSchema,jobNotificationListSchema } from '../src/contracts/jobs';
describe('job control boundary',()=>{
  it('normalizes request identity while refusing browser supplied actor, payload or state',()=>{
    const body={requestKey:'AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA',expectedUpdatedAt:'2026-10-04T12:00:00.000Z'};
    expect(jobControlSchema.parse(body).requestKey).toBe(body.requestKey.toLowerCase());
    for(const extra of [{actorId:2},{payload:{devices:[1]}},{state:'completed'}])expect(jobControlSchema.safeParse({...body,...extra}).success).toBe(false);
  });
  it('distinguishes cancellation request from cancellation and validates list bounds and notification booleans',()=>{
    expect(jobListSchema.parse({state:'cancel_requested'}).state).toBe('cancel_requested');
    expect(jobListSchema.parse({state:'cancelled'}).state).toBe('cancelled');
    expect(jobListSchema.safeParse({limit:101}).success).toBe(false);
    expect(jobListSchema.safeParse({kind:'arbitrary_worker'}).success).toBe(false);
    expect(jobNotificationListSchema.parse({unreadOnly:'false'}).unreadOnly).toBe('false');
    expect(jobNotificationListSchema.safeParse({userId:2}).success).toBe(false);
  });
});
