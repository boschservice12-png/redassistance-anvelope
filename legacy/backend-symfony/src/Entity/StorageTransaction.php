<?php

namespace App\Entity;

use App\Repository\StorageTransactionRepository;
use Doctrine\ORM\Mapping as ORM;

/**
 * Jurnalul de audit — INSERT-ONLY. Fără UPDATE, fără DELETE. Fiecare acțiune
 * (STORE, OVERRIDE, DELIVER, RBAC_CHANGE...) scrie un rând nou cu snapshot de
 * rol la momentul acțiunii. Aceasta este dovada auditabilă a sistemului.
 *
 * Imutabilitatea NU este doar convenție: nu există setteri, iar controllerul
 * nu expune PUT/DELETE pe această resursă.
 */
#[ORM\Entity(repositoryClass: StorageTransactionRepository::class)]
#[ORM\Table(name: 'gum_log')]
#[ORM\Index(name: 'idx_log_set', columns: ['tenant_id', 'set_id'])]
class StorageTransaction
{
    #[ORM\Id]
    #[ORM\GeneratedValue]
    #[ORM\Column(type: 'bigint')]
    private ?int $id = null;

    #[ORM\ManyToOne(targetEntity: Tenant::class)]
    #[ORM\JoinColumn(nullable: false)]
    private Tenant $tenant;

    #[ORM\Column(length: 64)]
    private string $setId;

    #[ORM\Column(length: 40)]
    private string $ev;

    #[ORM\Column(length: 120)]
    private string $byUser;

    /** Snapshot de rol — imutabil, nu se recalculează niciodată. */
    #[ORM\Column(length: 40)]
    private string $role;

    #[ORM\Column(type: 'text', nullable: true)]
    private ?string $detail = null;

    #[ORM\Column(length: 40, nullable: true)]
    private ?string $flag = null;

    #[ORM\Column(type: 'datetimetz_immutable')]
    private \DateTimeImmutable $createdAt;

    public function __construct(
        Tenant $tenant,
        string $setId,
        string $ev,
        string $byUser,
        string $role,
        ?string $detail = null,
        ?string $flag = null
    ) {
        $this->tenant = $tenant;
        $this->setId = $setId;
        $this->ev = $ev;
        $this->byUser = $byUser;
        $this->role = $role;
        $this->detail = $detail;
        $this->flag = $flag;
        $this->createdAt = new \DateTimeImmutable();
    }

    public function getId(): ?int { return $this->id; }
    public function getSetId(): string { return $this->setId; }
    public function getEv(): string { return $this->ev; }
    public function getByUser(): string { return $this->byUser; }
    public function getRole(): string { return $this->role; }
    public function getDetail(): ?string { return $this->detail; }
    public function getFlag(): ?string { return $this->flag; }
    public function getCreatedAt(): \DateTimeImmutable { return $this->createdAt; }

    public function toArray(): array
    {
        return [
            'id' => $this->id,
            'set_id' => $this->setId,
            'ev' => $this->ev,
            'by_user' => $this->byUser,
            'role' => $this->role,
            'detail' => $this->detail,
            'flag' => $this->flag,
            'created_at' => $this->createdAt->format(\DateTimeInterface::ATOM),
        ];
    }
}
