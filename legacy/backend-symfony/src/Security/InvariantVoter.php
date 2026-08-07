<?php

namespace App\Security;

use App\Entity\TireSet;
use Symfony\Component\Security\Core\Authentication\Token\TokenInterface;
use Symfony\Component\Security\Core\Authorization\Voter\Voter;

/**
 * Impune invariantele care NU pot fi dezactivate din UI. Rulează server-side,
 * la fiecare scriere. Chiar dacă frontend-ul e ocolit, aceste reguli țin.
 *
 *   OVERRIDE  → motivul (detail) e obligatoriu
 *   DELIVER   → tranziția la DELIVERED cere semnătură atașată în payload
 *   STORE     → tranziția la STORED cere dublu scan (raft + set)
 */
final class InvariantVoter extends Voter
{
    public const WRITE_SET = 'INVARIANT_WRITE_SET';
    public const WRITE_LOG = 'INVARIANT_WRITE_LOG';

    protected function supports(string $attribute, mixed $subject): bool
    {
        return in_array($attribute, [self::WRITE_SET, self::WRITE_LOG], true);
    }

    protected function voteOnAttribute(string $attribute, mixed $subject, TokenInterface $token): bool
    {
        if ($attribute === self::WRITE_LOG) {
            return $this->checkLog($subject);
        }
        return $this->checkSet($subject);
    }

    private function checkLog(array $s): bool
    {
        $ev = strtoupper((string) ($s['ev'] ?? ''));
        // OVERRIDE cere motiv nenul.
        if ($ev === 'OVERRIDE' && trim((string) ($s['detail'] ?? '')) === '') {
            return false;
        }
        return true;
    }

    private function checkSet(array $s): bool
    {
        $data = $s['data'] ?? [];
        $prev = $s['prev'] ?? null;
        $next = $s['next'] ?? null;

        // DELIVER: → DELIVERED cere semnătură.
        if ($next === TireSet::DELIVERED && $prev !== TireSet::DELIVERED) {
            if (empty($data['signature'])) {
                return false;
            }
        }

        // STORE: → STORED cere dublu scan (raft + set).
        if ($next === TireSet::STORED && $prev !== TireSet::STORED) {
            $scanRaft = !empty($data['scanRaft']) || !empty($data['raft']);
            $scanSet = !empty($data['scanSet']) || !empty($data['setScan']);
            if (!($scanRaft && $scanSet)) {
                return false;
            }
        }

        return true;
    }
}
