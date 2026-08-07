<?php

namespace App\Entity;

use App\Repository\UserRepository;
use Doctrine\ORM\Mapping as ORM;
use Symfony\Component\Security\Core\User\PasswordAuthenticatedUserInterface;
use Symfony\Component\Security\Core\User\UserInterface;
use Symfony\Component\Uid\Uuid;

/**
 * Utilizator de service. Rolul (ROLE_RECEPTIE / ROLE_DEPOZITAR / ROLE_MESTER /
 * ROLE_ADMIN) determină ce acțiuni sunt permise — vezi InvariantVoter.
 */
#[ORM\Entity(repositoryClass: UserRepository::class)]
#[ORM\Table(name: 'app_user')]
#[ORM\UniqueConstraint(name: 'uniq_username', columns: ['username'])]
class User implements UserInterface, PasswordAuthenticatedUserInterface
{
    #[ORM\Id]
    #[ORM\Column(type: 'uuid', unique: true)]
    private Uuid $id;

    #[ORM\Column(length: 180)]
    private string $username;

    #[ORM\Column]
    private string $password;

    /** @var string[] */
    #[ORM\Column]
    private array $roles = ['ROLE_RECEPTIE'];

    #[ORM\ManyToOne(targetEntity: Tenant::class)]
    #[ORM\JoinColumn(nullable: false)]
    private Tenant $tenant;

    public function __construct(string $username, Tenant $tenant)
    {
        $this->id = Uuid::v4();
        $this->username = $username;
        $this->tenant = $tenant;
    }

    public function getId(): Uuid { return $this->id; }
    public function getUsername(): string { return $this->username; }
    public function getUserIdentifier(): string { return $this->username; }

    public function getPassword(): string { return $this->password; }
    public function setPassword(string $p): self { $this->password = $p; return $this; }

    /** @return string[] */
    public function getRoles(): array
    {
        $roles = $this->roles;
        $roles[] = 'ROLE_USER';
        return array_unique($roles);
    }
    public function setRoles(array $roles): self { $this->roles = $roles; return $this; }
    /** Rolul primar, folosit ca snapshot în StorageTransaction. */
    public function primaryRole(): string { return $this->roles[0] ?? 'ROLE_USER'; }

    public function getTenant(): Tenant { return $this->tenant; }

    public function eraseCredentials(): void {}
}
