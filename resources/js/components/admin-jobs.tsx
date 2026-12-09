import { formatTime, StatusBadge } from './admin-shell';
import { Empty, Table, Td, Th } from './admin-ui';

export interface JobRow {
    id: string;
    kind: string;
    status: string;
    attempts: number;
    lastError: string | null;
    createdAt: string;
    updatedAt: string;
}

export function JobTable({ jobs }: { jobs: JobRow[] }) {
    if (jobs.length === 0) {
        return <Empty hint="Run a Deployment so Jobs show up here.">No Jobs yet.</Empty>;
    }

    return (
        <Table>
            <thead>
                <tr>
                    <Th>Kind</Th>
                    <Th>Status</Th>
                    <Th>Attempts</Th>
                    <Th>Error</Th>
                    <Th>Created</Th>
                    <Th>Updated</Th>
                </tr>
            </thead>
            <tbody>
                {jobs.map((job) => (
                    <tr key={job.id}>
                        <Td className="font-mono text-[11.5px] text-kumo-default">{job.kind}</Td>
                        <Td>
                            <StatusBadge status={job.status} />
                        </Td>
                        <Td className="tabular-nums">{job.attempts}</Td>
                        <Td className="max-w-[320px] truncate text-kumo-danger">{job.lastError ?? 'none yet'}</Td>
                        <Td className="text-kumo-subtle">{formatTime(job.createdAt)}</Td>
                        <Td className="text-kumo-subtle">{formatTime(job.updatedAt)}</Td>
                    </tr>
                ))}
            </tbody>
        </Table>
    );
}
